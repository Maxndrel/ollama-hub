import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { useAuth } from "./lib/auth";
import { Agents } from "./pages/Agents";
import { Chat } from "./pages/Chat";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";
import { Models } from "./pages/Models";
import { Placeholder } from "./pages/Placeholder";
import { RunDetail } from "./pages/RunDetail";
import { Runs } from "./pages/Runs";

function RequireAuth(): React.ReactNode {
  const { authed } = useAuth();
  return authed ? <Outlet /> : <Navigate to="/login" replace />;
}

export function App(): React.ReactNode {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<RequireAuth />}>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="chat/:conversationId?" element={<Chat />} />
          <Route path="models" element={<Models />} />
          <Route path="agents" element={<Agents />} />
          <Route path="runs" element={<Runs />} />
          <Route path="runs/:runId" element={<RunDetail />} />
          <Route path="settings" element={<Placeholder title="Settings" note="Not built yet." />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
