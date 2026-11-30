import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRemoteAnnotationStore } from "@codecaine-ai/prompt-kit/annotations";
import { PromptInlineLab } from "@codecaine-ai/prompt-kit/ui/lab";
import { fetchPrompt, type LoadedPrompt } from "../../shared/catalog";

export type PromptLabProps = { promptKey: string };

/** Loads one catalog prompt and mounts the Lab on it, with requests saved through the studio's proxy. */
export function PromptLab({ promptKey }: PromptLabProps) {
  const [prompt, setPrompt] = useState<LoadedPrompt | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchPrompt(promptKey).then(
      (next) => { if (active) setPrompt(next); },
      (cause: Error) => { if (active) setError(cause.message); },
    );
    return () => { active = false; };
  }, [promptKey]);

  const latestReload = useRef(0);

  // A refresh can update declarations without changing the saved document.
  const reloadPrompt = useCallback(() => {
    const request = ++latestReload.current;
    fetchPrompt(promptKey).then((next) => {
      if (request === latestReload.current) {
        setPrompt((current) => current?.hash === next.hash ? { ...next, document: current.document } : next);
      }
    }, () => {});
  }, [promptKey]);

  if (error) return <p className="studio-message" data-tone="danger">{error}</p>;
  if (!prompt) return <p className="studio-message">Loading the prompt…</p>;
  // A new revision remounts the Lab, which reads its document only on mount.
  return <LoadedLab key={prompt.hash} prompt={prompt} onError={setError} onPromptChanged={reloadPrompt} />;
}

function LoadedLab({ prompt, onError, onPromptChanged }: { prompt: LoadedPrompt; onError: (message: string) => void; onPromptChanged: () => void }) {
  // The studio's own origin: /api/annotations goes through its proxy, which adds the service token.
  const store = useMemo(
    () => createRemoteAnnotationStore({
      baseUrl: window.location.origin,
      promptPath: prompt.promptPath,
      root: prompt.root,
      onError: (cause) => onError(`Request not saved: ${cause.message}`),
    }),
    [prompt.promptPath, prompt.root, onError],
  );

  useEffect(() => {
    let showInitialReadError = true;
    store.load().catch((cause: Error) => {
      if (showInitialReadError) onError(`Requests not loaded: ${cause.message}`);
    });
    // An agent's reply or resolve arrives on the event stream: reload this prompt's requests and text.
    const events = new EventSource("/api/events");
    events.onmessage = (message) => {
      const event = JSON.parse(message.data) as { root?: string; path?: string };
      if (event.root !== prompt.root || event.path !== prompt.promptPath) return;
      void store.load().then(() => { showInitialReadError = false; }, () => {});
      onPromptChanged();
    };
    return () => {
      showInitialReadError = false;
      events.close();
    };
  }, [store, prompt.root, prompt.promptPath, onError, onPromptChanged]);

  return (
    <div className="studio-lab">
      <PromptInlineLab
        prompt={prompt.document}
        declaredVariables={prompt.declaredVariables ?? "unknown"}
        savedHash={prompt.hash}
        annotationStore={store}
        followTheme
      />
    </div>
  );
}
