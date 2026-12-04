import { useCallback, useEffect, useRef, useState } from "react";
import { type LiveMode, openLiveChannel } from "../../services/liveChannel";
import {
  closeConversation,
  conversationStreamUrl,
  conversationTicket,
  getConversation,
  sendMessage,
  SupportError,
  type SupportId,
  type Upload,
} from "../../services/supportApi";
import {
  applyDetail,
  applyMessage,
  applyStreamEvent,
  emptyThread,
  type Thread,
} from "../../utils/supportThread";

const isGone = (error: unknown) => error instanceof SupportError && error.kind === "not-found";

/**
 * SCRUM-47. Follows one request while it is on screen: its stream, polling when that fails, and
 * the two things its owner can do. The caller mounts it again for another request.
 */
export function useSupportThread(id: SupportId, onGone: () => void) {
  const [thread, setThread] = useState<Thread>(emptyThread);
  const [mode, setMode] = useState<LiveMode>("connecting");
  const [loadFailed, setLoadFailed] = useState(false);
  /** The thread as of now, for callbacks that outlive a render. */
  const latest = useRef(emptyThread);
  const gone = useRef(onGone);
  gone.current = onGone;

  const update = useCallback((change: (current: Thread) => Thread) => {
    latest.current = change(latest.current);
    setThread(latest.current);
  }, []);

  const load = useCallback(async () => {
    const since = latest.current.revision;
    try {
      const detail = await getConversation(id);
      update((current) => applyDetail(current, detail, since));
      setLoadFailed(false);
    } catch (error) {
      setLoadFailed(true);
      throw error;
    }
  }, [id, update]);

  useEffect(() => {
    const channel = openLiveChannel({
      ticket: () => conversationTicket(id),
      url: (ticket) => conversationStreamUrl(id, ticket),
      events: ["status", "message", "queue"],
      onEvent: (type, data) => update((current) => applyStreamEvent(current, type, data)),
      load,
      isFatal: isGone,
      onFatal: () => gone.current(),
      onMode: setMode,
    });
    return channel.close;
  }, [id, load, update]);

  /** Throws a SupportError when the message was not saved. */
  const send = async (text: string, upload?: Upload) => {
    const posted = await sendMessage(id, text, upload);
    update((current) => applyMessage(current, posted.message));
    // A reply can reopen the request; the stream says so too, polling only every 5 seconds.
    void load().catch(() => undefined);
  };

  const close = async () => {
    const since = latest.current.revision;
    const detail = await closeConversation(id);
    update((current) => applyDetail(current, detail, since));
  };

  const reload = () => void load().catch(() => undefined);

  return { thread, mode, loadFailed, send, close, reload };
}
