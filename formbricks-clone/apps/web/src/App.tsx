import { usePath, navigate } from "./router";
import { Dashboard } from "./pages/Dashboard";
import { Builder } from "./pages/Builder";
import { Results } from "./pages/Results";
import { Renderer } from "./pages/Renderer";
import { Embed } from "./pages/Embed";

export function App() {
  const path = usePath();

  if (path.startsWith("/s/")) {
    const publicId = path.split("/")[2] ?? "";
    return <Renderer publicId={publicId} embedded={new URLSearchParams(window.location.search).get("embed") === "1"} />;
  }
  if (path.startsWith("/builder/")) return <Builder id={Number(path.split("/")[2])} />;
  if (path.startsWith("/results/")) return <Results id={Number(path.split("/")[2])} />;
  if (path.startsWith("/embed/")) return <Embed id={Number(path.split("/")[2])} />;

  return (
    <div>
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <button className="text-lg font-bold text-indigo-600" onClick={() => navigate("/")}>
            Formbricks Clone
          </button>
          <span className="text-xs text-slate-500">surveys open-source · privacy-first</span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Dashboard />
      </main>
    </div>
  );
}
