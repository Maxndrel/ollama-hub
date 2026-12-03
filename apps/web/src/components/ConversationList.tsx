import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { deleteConversation, listConversations, renameConversation } from "../lib/chat-api";
import { Icon } from "./Icon";
import { buttonClass } from "./ui";

const ROW_ACTION =
  "grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100";

export function ConversationList({
  activeId,
  onPick,
}: {
  readonly activeId: string | undefined;
  readonly onPick?: () => void;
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
    <aside className="flex max-h-56 w-full flex-col gap-3 rounded-2xl border border-rule bg-panel/60 p-3 backdrop-blur-sm md:max-h-none md:w-64 md:shrink-0">
      <button
        type="button"
        onClick={() => {
          void navigate("/chat");
          onPick?.();
        }}
        className={`${buttonClass("primary")} w-full`}
      >
        <Icon name="plus" className="h-4 w-4" />
        New chat
      </button>
      <ul className="-mx-1 flex-1 space-y-0.5 overflow-y-auto px-1">
        {list.isPending && <li className="px-2 text-sm text-slate-400">Loading...</li>}
        {list.isError && <li className="px-2 text-sm text-flare">Could not load conversations.</li>}
        {list.isSuccess && list.data.length === 0 && (
          <li className="px-2 text-sm text-slate-400">No conversations yet.</li>
        )}
        {list.data?.map((conversation) => (
          <li
            key={conversation.id}
            className={`group flex items-center gap-1 rounded-xl pl-3 text-sm transition ${
              conversation.id === activeId
                ? "bg-raised text-paper shadow-[inset_3px_0_0_var(--color-ember)]"
                : "text-slate-300 hover:bg-raised/60"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                void navigate(`/chat/${conversation.id}`);
                onPick?.();
              }}
              className="min-h-10 min-w-0 flex-1 truncate text-left"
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
              className={`${ROW_ACTION} hover:bg-ink/60 hover:text-paper`}
            >
              <Icon name="edit" className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={`Delete ${conversation.title}`}
              onClick={() => {
                if (window.confirm(`Delete "${conversation.title}"?`)) {
                  remove.mutate(conversation.id);
                }
              }}
              className={`${ROW_ACTION} mr-1 hover:bg-flare/15 hover:text-flare`}
            >
              <Icon name="trash" className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
