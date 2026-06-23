import { useState, useRef, useEffect } from "react";
import "./App.css";

const API_BASE = "http://localhost:8000";

function App() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const scrollRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function handleUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    const formData = new FormData();
    formData.append("file", file);
    try {
      const res = await fetch(`${API_BASE}/api/upload`, {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        const errorBody = await res.json().catch(() => null);
        const errorMessage =
          errorBody?.detail?.message ||
          (typeof errorBody?.detail === "string" ? errorBody.detail : null) ||
          errorBody?.message ||
          res.statusText ||
          "Upload failed";
        throw new Error(errorMessage);
      }
      const data = await res.json();
      setDocuments((prev) => [...prev, data.filename]);
      setMessages((prev) => [
        ...prev,
        {
          role: "system",
          content: `Indexed "${data.filename}" — ${data.chunks_indexed} chunks added to the library.`,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "system", content: `Upload failed: ${err.message}` },
      ]);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSend() {
    const text = input.trim();
    if (!text || isStreaming) return;

    setMessages((prev) => [...prev, { role: "user", content: text }]);
    setInput("");
    setIsStreaming(true);
    setMessages((prev) => [...prev, { role: "assistant", content: "" }]);

    try {
      const res = await fetch(`${API_BASE}/api/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, session_id: sessionId }),
      });

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop();

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const payload = JSON.parse(line.slice(6));

          if (payload.type === "session") {
            setSessionId(payload.session_id);
          } else if (payload.type === "token") {
            const chunk =
              typeof payload.content === "string"
                ? payload.content
                : JSON.stringify(payload.content);
            setMessages((prev) => {
              const next = [...prev];
              next[next.length - 1] = {
                role: "assistant",
                content: next[next.length - 1].content + chunk,
              };
              return next;
            });
          } else if (payload.type === "error") {
            setMessages((prev) => {
              const next = [...prev];
              next[next.length - 1] = {
                role: "assistant",
                content: `Error: ${payload.content}`,
              };
              return next;
            });
          }
        }
      }
    } catch (err) {
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = {
          role: "assistant",
          content: `Connection error: ${err.message}`,
        };
        return next;
      });
    } finally {
      setIsStreaming(false);
    }
  }

  function handleKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div className="app">
      <aside className="library">
   
        <p className="library-sub">An agent that reads what you give it.</p>

        <label className="upload-btn">
          {isUploading ? "Indexing…" : "Add a document"}
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.txt,.md"
            onChange={handleUpload}
            disabled={isUploading}
            hidden
          />
        </label>

        <div className="shelf">
          <h2>In the library</h2>
          {documents.length === 0 ? (
            <p className="shelf-empty">Nothing here yet. Add a PDF, .txt, or .md file to begin.</p>
          ) : (
            <ul>
              {documents.map((doc, i) => (
                <li key={i}>
                  <span className="doc-index">{String(i + 1).padStart(2, "0")}</span>
                  {doc}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="library-footer">
          <span className="status-dot" />
          session {sessionId ? sessionId.slice(0, 8) : "—"}
        </div>
      </aside>

      <main className="chat">
        <div className="chat-scroll">
          {messages.length === 0 && (
            <div className="empty-state">
              <p>Ask something. If it's in your documents, I'll find it.</p>
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={`bubble ${m.role}`}>
              {m.role !== "system" && <span className="bubble-label">{m.role === "user" ? "You" : "Agent"}</span>}
              <div className="bubble-content">
                {m.content || (isStreaming && i === messages.length - 1 ? "…" : "")}
              </div>
            </div>
          ))}
          <div ref={scrollRef} />
        </div>

        <div className="composer">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about your documents…"
            rows={1}
          />
          <button onClick={handleSend} disabled={isStreaming || !input.trim()}>
            Send
          </button>
        </div>
      </main>
    </div>
  );
}

export default App;
