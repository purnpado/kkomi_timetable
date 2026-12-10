import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/app.css";
import "./styles/layout-extras.css";
import "./styles/radix.css";
import "./styles/motion-prompt.css";

const PublicSurveyPage = lazy(() => import("./features/survey/PublicSurveyPage"));
const publicSurveyToken = new URLSearchParams(window.location.search).get("survey") || "";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {publicSurveyToken ? (
      <Suspense fallback={<div style={{ padding: 32, textAlign: "center" }}>설문 화면을 여는 중...</div>}>
        <PublicSurveyPage token={publicSurveyToken} />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>
);
