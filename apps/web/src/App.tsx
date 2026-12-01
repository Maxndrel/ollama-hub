import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { useAuth } from "./lib/auth";
import { Chat } from "./pages/Chat";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";
import { Placeholder } from "./pages/Placeholder";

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
          <Route path="models" element={<Placeholder title="Models" note="Built in Step 9." />} />
          <Route path="agents" element={<Placeholder title="Agents" note="Built in Step 11." />} />
          <Route path="settings" element={<Placeholder title="Settings" note="Not built yet." />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
