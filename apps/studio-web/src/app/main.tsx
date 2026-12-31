import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import { CrashScreen } from "./CrashScreen";
import { StudioRoot } from "./StudioRoot";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CrashScreen>
      <StudioRoot />
    </CrashScreen>
  </StrictMode>
);
