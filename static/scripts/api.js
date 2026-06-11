// -------------------------------------------------
// api.js — Send a prompt to the server
// -------------------------------------------------

console.log("api.js loading...");

async function sendPrompt(prompt, onTurn, onMetrics, onError, options) {
  console.log("sendPrompt called with prompt:", prompt.substring(0, 50));
  var signal = options && options.signal;
  
  try {
    logClear(true);
    
    const response = await fetch("/stream_chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: signal,
      body: JSON.stringify({ prompt: prompt }),
    });

    if (!response.ok) {
      logError("HTTP error: " + response.status, true);
      onError(new Error("Network response was not ok"));
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      if (signal && signal.aborted) {
        throw new DOMException("The operation was aborted.", "AbortError");
      }

      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");

      // Keep the last incomplete line in the buffer
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.trim()) continue;

        try {
          const obj = JSON.parse(line);

          if (obj.type === "turn") {
            console.log("Parsed turn -> enqueue", obj.speaker);
            if (typeof onTurn === "function") {
              onTurn(obj);
            }
          } else if (obj.type === "metrics") {
            console.log("Metrics received");
            if (typeof onMetrics === "function") {
              onMetrics(obj);
            }
          }
        } catch (e) {
          logError("Failed to parse JSON line: " + e.message, true);
          console.error("Parse error on line:", line);
        }
      }
    }

    // Process any remaining buffer
    if (buffer.trim()) {
      try {
        const obj = JSON.parse(buffer);
        if (obj.type === "turn") {
          console.log("Parsed turn -> enqueue", obj.speaker);
          if (typeof onTurn === "function") {
            onTurn(obj);
          }
        } else if (obj.type === "metrics") {
          console.log("Metrics received");
          if (typeof onMetrics === "function") {
            onMetrics(obj);
          }
        }
      } catch (e) {
        logError("Failed to parse final buffer: " + e.message, true);
      }
    }

    console.log("Stream ended successfully");
  } catch (error) {
    if (error && error.name === "AbortError") {
      console.log("sendPrompt aborted");
      throw error;
    }

    console.error("sendPrompt error:", error);
    logError("Fetch error: " + error.message, true);
    onError(error);
    throw error;
  }
}
