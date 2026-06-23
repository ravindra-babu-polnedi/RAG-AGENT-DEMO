
import os
import uuid
import json
from contextlib import asynccontextmanager

from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from dotenv import load_dotenv

from langchain_core.documents import Document
from langchain_google_genai._common import GoogleGenerativeAIError
from langchain_core.tools import tool
from langchain_core.vectorstores import InMemoryVectorStore
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_google_genai import ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings
from langchain.agents import create_agent
from langchain.messages import HumanMessage
from langgraph.checkpoint.memory import InMemorySaver

load_dotenv()


embeddings = GoogleGenerativeAIEmbeddings(model="models/gemini-embedding-001")
vector_store = InMemoryVectorStore(embeddings)
splitter = RecursiveCharacterTextSplitter(chunk_size=800, chunk_overlap=100)

uploaded_filenames: list[str] = []
checkpointer = InMemorySaver()


@tool
def search_documents(query: str) -> str:
    """Search the uploaded documents for information relevant to the query.
    Use this whenever the user asks something that might be answered by
    content in an uploaded file."""
    if not uploaded_filenames:
        return "No documents have been uploaded yet. Ask the user to upload one first."
    results = vector_store.similarity_search(query, k=4)
    if not results:
        return "No relevant content found in the uploaded documents."
    return "\n\n---\n\n".join(doc.page_content for doc in results)


def build_agent():
    llm = ChatGoogleGenerativeAI(
        model="gemini-3.1-flash-lite",
        temperature=0.3,
        google_api_key=os.getenv("GOOGLE_API_KEY"),
    )
    return create_agent(
        model=llm,
        tools=[search_documents],
        system_prompt=(
            "You are a helpful research assistant. When the user asks about "
            "specific facts that could be in an uploaded document, use the "
            "search_documents tool before answering. Always be concise. "
            "If the documents don't contain the answer, say so plainly "
            "rather than guessing."
        ),
        checkpointer=checkpointer,
    )


agent = build_agent()



app = FastAPI(title="RAG Agent Demo")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], 
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatRequest(BaseModel):
    message: str
    session_id: str | None = None


@app.post("/api/upload")
async def upload_document(file: UploadFile = File(...)):
    if not file.filename.lower().endswith((".pdf", ".txt", ".md")):
        raise HTTPException(status_code=400, detail="Only .pdf, .txt, or .md files are supported.")

    contents = await file.read()
    tmp_path = f"/tmp/{uuid.uuid4()}_{file.filename}"
    with open(tmp_path, "wb") as f:
        f.write(contents)

    try:
        if file.filename.lower().endswith(".pdf"):
            from langchain_community.document_loaders import PyPDFLoader
            docs = PyPDFLoader(tmp_path).load()
        else:
            text = contents.decode("utf-8", errors="ignore")
            docs = [Document(page_content=text, metadata={"source": file.filename})]

        split_docs = splitter.split_documents(docs)
        try:
            vector_store.add_documents(split_docs)
            uploaded_filenames.append(file.filename)
        except GoogleGenerativeAIError as e:
            raise HTTPException(
                status_code=503,
                detail={
                    "error": "Embedding failed",
                    "message": (
                        "Document upload could not be indexed because the embedding service "
                        "is temporarily unavailable or quota has been exhausted. "
                        "Please check your API usage and try again later."
                    ),
                    "cause": str(e),
                },
            ) from e
    finally:
        os.remove(tmp_path)

    return {
        "filename": file.filename,
        "chunks_indexed": len(split_docs),
        "total_documents": len(uploaded_filenames),
    }


@app.get("/api/documents")
async def list_documents():
    return {"documents": uploaded_filenames}


def extract_text(content) -> str:
    """Normalize AIMessageChunk.content to a plain string.

    Depending on the provider, .content can be a plain string OR a list of
    content blocks like [{"type": "text", "text": "..."}]. Sending the raw
    list straight to the frontend results in it being stringified as
    '[object Object]' once it lands in JS, since JS coerces arrays of
    objects to a string by calling .toString() on each item.
    """
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict):
                parts.append(block.get("text", ""))
        return "".join(parts)
    return ""


@app.post("/api/chat/stream")
async def chat_stream(req: ChatRequest):
    session_id = req.session_id or str(uuid.uuid4())
    config = {"configurable": {"thread_id": session_id}}

    def event_generator():
        yield f"data: {json.dumps({'type': 'session', 'session_id': session_id})}\n\n"
        try:
            for token, metadata in agent.stream(
                {"messages": [HumanMessage(content=req.message)]},
                config,
                stream_mode="messages",
            ):
                if metadata.get("langgraph_node") == "tools":
                    continue
                text = extract_text(token.content)
                if text:
                    yield f"data: {json.dumps({'type': 'token', 'content': text})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'type': 'error', 'content': str(e)})}\n\n"
        yield f"data: {json.dumps({'type': 'done'})}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")


