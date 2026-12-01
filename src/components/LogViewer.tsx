"use client";

import { useEffect, useRef, useState } from "react";

// Parent keys this component by runId, so state resets on run change.
export function LogViewer({ runId }: { runId: string }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const source = new EventSource(`/api/runs/${runId}/stream`);
    source.addEventListener("log", (e) => setText((t) => t + JSON.parse((e as MessageEvent).data)));
    source.addEventListener("end", () => source.close());
    source.onerror = () => source.close();
    return () => source.close();
  }, [runId]);

  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [text]);

  return (
    <pre
      className="mt-2.5 max-h-80 overflow-auto rounded-md border bg-black/60 p-2.5 text-xs whitespace-pre-wrap"
      ref={ref}
    >
      {text || "Waiting for output..."}
    </pre>
  );
}
