import { useEffect, useState } from "react";
import type { Survey } from "@opinly/shared";
import { api } from "../api";
import { navigate } from "../router";

function CopyBox({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mb-4">
      <p className="mb-1 text-xs font-semibold uppercase text-slate-500">{label}</p>
      <pre className="overflow-x-auto rounded bg-slate-900 p-3 text-xs leading-relaxed text-slate-100">{code}</pre>
      <button
        className="mt-1 rounded border px-3 py-1 text-xs hover:bg-slate-100"
        onClick={async () => {
          await navigator.clipboard.writeText(code).catch(() => {});
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "copiado ✓" : "copiar"}
      </button>
    </div>
  );
}

export function Embed({ id }: { id: number }) {
  const [survey, setSurvey] = useState<Survey | null>(null);
  useEffect(() => { api.getSurvey(id).then(setSurvey).catch(() => {}); }, [id]);

  if (!survey) return <p className="text-sm text-slate-500">carregando…</p>;
  const origin = window.location.origin;

  return (
    <div>
      <button className="mb-4 text-sm text-indigo-600 hover:underline" onClick={() => navigate("/")}>← Dashboard</button>
      <h1 className="mb-4 text-lg font-bold">Embed — {survey.title}</h1>
      <p className="mb-4 text-sm text-slate-600">
        Cole um dos snippets abaixo no seu site. O modo iframe abre o survey em página própria; o widget injeta um
        botão flutuante com modal. Requer o survey <strong>publicado</strong>.
      </p>

      <CopyBox
        label="iframe (mais simples)"
        code={`<iframe\n  src="${origin}/s/${survey.publicId}?embed=1"\n  style="width:100%;height:600px;border:0;border-radius:12px"\n  title="${survey.title}"\n></iframe>`}
      />

      <CopyBox
        label="widget JS (botão flutuante)"
        code={`<script\n  src="${origin}/embed.js"\n  data-web="${origin}"\n  data-survey="${survey.publicId}"\n  defer\n></script>`}
      />

      <div className="rounded border bg-white p-4">
        <p className="mb-2 text-sm font-medium">Pré-visualização do iframe:</p>
        <iframe src={`/s/${survey.publicId}?embed=1`} className="h-96 w-full rounded border" title="preview" />
      </div>
    </div>
  );
}
