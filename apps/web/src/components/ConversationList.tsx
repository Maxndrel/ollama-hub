import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { deleteConversation, listConversations, renameConversation } from "../lib/chat-api";

export function ConversationList({
  activeId,
}: {
  readonly activeId: string | undefined;
}): React.ReactNode {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ["conversations"], queryFn: listConversations });

  const remove = useMutation({
    mutationFn: deleteConversation,
    onSuccess: async (_data, id) => {
      await queryClient.invalidateQueries({ queryKey: ["conversations"] });
      if (id === activeId) {
        void navigate("/chat");
      }
    },
  });

  const rename = useMutation({
    mutationFn: (input: { id: string; title: string }) => renameConversation(input.id, input.title),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["conversations"] }),
  });

  return (
    <aside className="flex max-h-32 w-full flex-col gap-2 md:max-h-none md:w-56 md:shrink-0">
      <button
        type="button"
        onClick={() => {
          void navigate("/chat");
        }}
        className="rounded bg-sky-500 px-3 py-2 text-sm font-medium text-slate-950"
      >
        New chat
      </button>
      <ul className="flex-1 space-y-1 overflow-y-auto">
        {list.isError && <li className="text-sm text-red-400">Could not load conversations.</li>}
        {list.data?.map((conversation) => (
          <li
            key={conversation.id}
            className={`group flex items-center gap-1 rounded px-2 py-1.5 text-sm ${
              conversation.id === activeId ? "bg-slate-700" : "hover:bg-slate-800"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                void navigate(`/chat/${conversation.id}`);
              }}
              className="min-w-0 flex-1 truncate text-left"
              title={conversation.title}
            >
              {conversation.title}
            </button>
            <button
              type="button"
              aria-label={`Rename ${conversation.title}`}
              onClick={() => {
                const title = window.prompt("Rename conversation", conversation.title)?.trim();
                if (title !== undefined && title !== "" && title !== conversation.title) {
                  rename.mutate({ id: conversation.id, title });
                }
              }}
              className="text-slate-400 hover:text-white"
            >
              ✎
            </button>
            <button
              type="button"
              aria-label={`Delete ${conversation.title}`}
              onClick={() => {
                if (window.confirm(`Delete "${conversation.title}"?`)) {
                  remove.mutate(conversation.id);
                }
              }}
              className="text-slate-400 hover:text-red-400"
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
