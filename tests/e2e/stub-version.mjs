import http from "node:http";

http
  .createServer((_, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ environment: "test", commit: "abc1234" }));
  })
  .listen(4010, "127.0.0.1");
