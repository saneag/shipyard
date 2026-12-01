import { guardRequest } from "@/lib/guard";
import { LogTail } from "@/lib/log-tail";
import { isTerminal } from "@/lib/schema";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const { id } = await params;
  const { store } = getServices();
  const run = store.getRun(id);
  if (!run) return Response.json({ error: "Not found" }, { status: 404 });

  const tail = new LogTail(run.logPath);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: string) =>
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      while (!req.signal.aborted) {
        // Status first: a terminal status means the log was already flushed.
        const current = store.getRun(id);
        const text = tail.read();
        if (text) send("log", text);
        if (!current || isTerminal(current.status)) {
          send("end", current?.status ?? "unknown");
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      try {
        controller.close();
      } catch {
        // client already disconnected
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
