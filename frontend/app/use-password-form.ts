import { useLayoutEffect, useRef, useState } from "react";
import { watchSingleLine } from "./watch-single-line";
import { useLeaveWarning } from "./use-leave-warning";

// 再設定申込み・初回設定・再設定で、連打防止、離脱、入力を見直す操作をそろえる。
export function usePasswordForm<Result extends string>() {
  type State = "editing" | "saving" | Result;
  const form = useRef<HTMLFormElement>(null);
  const flight = useRef<AbortController | null>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const reviewing = useRef(false);
  const [state, setState] = useState<State>("editing");
  const [error, setError] = useState<{ name: string; message: string } | null>(null);
  const busy = state === "saving";
  useLeaveWarning(busy);

  useLayoutEffect(() => {
    const node = form.current;
    if (!node) return;
    const stop = watchSingleLine(node, input => {
      if (flight.current || input.matches(":disabled")) return;
      input.value = "";
      setError({ name: input.name, message: "改行を含めずに入力し直してください。" });
      input.focus();
    });
    return () => {
      stop();
      flight.current?.abort();
      flight.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (state === "editing" && reviewing.current) {
      reviewing.current = false;
      form.current?.querySelector("input")?.focus();
    }
    feedback.current?.focus();
  }, [state]);

  function show(name: string, message: string) {
    setError({ name, message });
    form.current?.querySelector<HTMLInputElement>('[name="' + name + '"]')?.focus();
  }

  function edit(name: string) {
    if (error?.name === name) setError(null);
    if (state === "rejected" || state === "too-large") setState("editing");
  }

  function review() {
    reviewing.current = true;
    setState("editing");
  }

  async function send(run: (signal: AbortSignal) => Promise<Result>) {
    if (flight.current || state !== "editing") return;
    const controller = new AbortController();
    flight.current = controller;
    setError(null);
    setState("saving");
    const result = await run(controller.signal);
    if (controller.signal.aborted) return;
    flight.current = null;
    if (result === "done" || result === "invalid" || result === "accepted") form.current?.reset();
    setState(result);
  }

  return { form, feedback, state, error, busy, show, edit, review, send };
}
