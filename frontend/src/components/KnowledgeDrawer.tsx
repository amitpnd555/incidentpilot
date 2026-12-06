"use client";

import React, { useEffect, useRef } from "react";
import { BookOpen, X } from "lucide-react";
import type { KnowledgeDocFull } from "@/lib/types";

interface KnowledgeDrawerProps {
  doc: KnowledgeDocFull | null;
  loading: boolean;
  onClose: () => void;
}

export function KnowledgeDrawer({ doc, loading, onClose }: KnowledgeDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (doc || loading) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [doc, loading]);

  // Fallback light-dismiss for browsers lacking native closedby="any"
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", handleClose);

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        );
      };
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) dialog.close();
      };
      dialog.addEventListener("pointerdown", onDown);
      dialog.addEventListener("pointerup", onUp);
      return () => {
        dialog.removeEventListener("close", handleClose);
        dialog.removeEventListener("pointerdown", onDown);
        dialog.removeEventListener("pointerup", onUp);
      };
    }

    return () => dialog.removeEventListener("close", handleClose);
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="kb-drawer-title"
      className="m-auto w-[min(92vw,760px)] max-h-[85vh] rounded-2xl border border-slate-700 bg-[#0B1220] p-0 text-slate-100 shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <BookOpen className="h-5 w-5 text-cyan-400" />
          <div>
            <h1 id="kb-drawer-title" className="text-sm font-semibold text-slate-100">
              {loading ? "Loading Knowledge Document..." : doc ? `${doc.id} — ${doc.title}` : ""}
            </h1>
            {doc && (
              <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                {doc.relative_path} • type={doc.type} • updated={doc.last_updated}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          autoFocus
          onClick={() => dialogRef.current?.close()}
          aria-label="Close document preview"
          className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="sre-scroll max-h-[68vh] overflow-y-auto p-5">
        {loading ? (
          <p className="text-xs text-slate-400">Fetching grounded document...</p>
        ) : doc ? (
          <pre className="whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950/90 p-4 font-mono text-xs leading-relaxed text-slate-200">
            {doc.content}
          </pre>
        ) : null}
      </div>
    </dialog>
  );
}
