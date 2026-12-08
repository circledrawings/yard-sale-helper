// A pretend Claude API for local tests, so testing never costs money.
// Answers POST /v1/messages with a fixed two-item result in the real reply format.
// Send a photo whose base64 contains "REFUSE" to get a refusal, "FAIL" to get a 500.
import http from "node:http";

const result = {
  photo_quality: "good",
  missed_hint: "",
  items: [
    { name: "Table lamp", search: "table lamp", category: "Home", quantity: 1, price: 8, price_low: 5, price_high: 12,
      confidence: "high", maybe_valuable: false, note: "", where: "left", box: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
    { name: "Teddy bear", search: "teddy bear plush", category: "Toys", quantity: 1, price: 3, price_low: 2, price_high: 5,
      confidence: "high", maybe_valuable: false, note: "", where: "middle", box: { x: 0.5, y: 0.5, w: 0.2, h: 0.3 } },
  ],
};

let calls = 0;
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.method === "GET" && req.url === "/calls") return res.end(String(calls));
    calls++;
    const reply = (status, obj) => { res.writeHead(status, { "content-type": "application/json", "request-id": "req_mock" }); res.end(JSON.stringify(obj)); };
    if (body.includes("FAIL")) return reply(500, { type: "error", error: { type: "api_error", message: "mock failure" } });
    const refuse = body.includes("REFUSE");
    reply(200, {
      id: "msg_mock", type: "message", role: "assistant", model: "claude-opus-5-5",
      content: refuse ? [] : [{ type: "text", text: JSON.stringify(result) }],
      stop_reason: refuse ? "refusal" : "end_turn", stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  });
}).listen(8788, "127.0.0.1", () => console.log("mock Claude API on http://127.0.0.1:8788"));
