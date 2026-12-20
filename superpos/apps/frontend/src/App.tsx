import { useEffect, useState } from "react";
import { Pdv } from "./pages/Pdv";
import { Totem } from "./pages/Totem";
import { Admin } from "./pages/Admin";

type Route = "/pdv" | "/totem" | "/admin";

function currentRoute(): Route {
  const h = window.location.hash as Route | "";
  return h === "/totem" || h === "/admin" ? h : "/pdv";
}

export function App() {
  const [route, setRoute] = useState<Route>(currentRoute);

  useEffect(() => {
    const onHash = () => setRoute(currentRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <div className="app">
      <nav className="topbar">
        <strong>SuperPOS</strong>
        <div className="tabs">
          <a href="#/pdv" className={route === "/pdv" ? "active" : ""}>PDV</a>
          <a href="#/totem" className={route === "/totem" ? "active" : ""}>Totem</a>
          <a href="#/admin" className={route === "/admin" ? "active" : ""}>Admin</a>
        </div>
      </nav>
      <main>
        {route === "/pdv" && <Pdv />}
        {route === "/totem" && <Totem />}
        {route === "/admin" && <Admin />}
      </main>
    </div>
  );
}
