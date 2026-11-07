/**
 * @module SYS-UI/WorkbenchLayout
 * Resizable 3-Pane Workbench Grid adapted from `local-ai`'s `WorkspaceLayout.tsx`.
 * Releases pointer capture on `blur`, `pagehide`, and `visibilitychange` per
 * `.context/references/typescript-browser-apps/browser-runtime.md#suspend-and-capabilities`.
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

interface ResizableDividerProps {
  readonly label: string;
  readonly ratio: number;
  readonly onDeltaPx: (deltaPx: number) => void;
}

export function ResizablePaneDivider({
  label,
  ratio,
  onDeltaPx,
}: ResizableDividerProps) {
  const dragStartX = useRef<number | null>(null);
  const activePointerId = useRef<number | null>(null);
  const dividerRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const releaseDrag = () => {
    const el = dividerRef.current;
    const pid = activePointerId.current;
    dragStartX.current = null;
    activePointerId.current = null;
    if (el && pid !== null && el.hasPointerCapture(pid)) {
      el.releasePointerCapture(pid);
    }
    setDragging(false);
  };

  useEffect(() => {
    if (!dragging) return;
    const onVisibility = () => {
      if (document.hidden) releaseDrag();
    };
    window.addEventListener("blur", releaseDrag);
    window.addEventListener("pagehide", releaseDrag);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", releaseDrag);
      window.removeEventListener("pagehide", releaseDrag);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [dragging]);

  return (
    <div
      ref={dividerRef}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={15}
      aria-valuemax={70}
      aria-valuenow={Math.round(ratio * 100)}
      className={`pane-divider${dragging ? " is-interacting" : ""}`}
      onPointerDown={(ev) => {
        if (ev.button !== 0 || !ev.isPrimary) return;
        ev.preventDefault();
        ev.currentTarget.setPointerCapture(ev.pointerId);
        dragStartX.current = ev.clientX;
        activePointerId.current = ev.pointerId;
        setDragging(true);
      }}
      onPointerMove={(ev) => {
        if (dragStartX.current === null || activePointerId.current !== ev.pointerId) {
          return;
        }
        const delta = ev.clientX - dragStartX.current;
        dragStartX.current = ev.clientX;
        onDeltaPx(delta);
      }}
      onPointerUp={releaseDrag}
      onPointerCancel={releaseDrag}
      onLostPointerCapture={releaseDrag}
    />
  );
}

export interface ThreePaneWorkbenchProps {
  readonly topBar: ReactNode;
  readonly banner?: ReactNode;
  readonly leftPane: ReactNode;
  readonly centerPane: ReactNode;
  readonly rightPane: ReactNode;
}

export function ThreePaneWorkbench({
  topBar,
  banner,
  leftPane,
  centerPane,
  rightPane,
}: ThreePaneWorkbenchProps) {
  const [leftPct, setLeftPct] = useState(25);
  const [centerPct, setCenterPct] = useState(39);
  const rightPct = Math.max(20, 100 - leftPct - centerPct);

  const adjustLeft = (deltaPx: number) => {
    const deltaPct = (deltaPx / Math.max(window.innerWidth, 800)) * 100;
    setLeftPct((prev) => Math.min(40, Math.max(18, prev + deltaPct)));
  };

  const adjustCenter = (deltaPx: number) => {
    const deltaPct = (deltaPx / Math.max(window.innerWidth, 800)) * 100;
    setCenterPct((prev) => Math.min(55, Math.max(24, prev + deltaPct)));
  };

  const gridStyle = {
    "--left-size": `${leftPct}%`,
    "--center-size": `${centerPct}%`,
    "--right-size": `${rightPct}%`,
  } as CSSProperties;

  return (
    <div className="workspace-ui">
      {topBar}
      {banner}
      <div className="workspace-stage">
        <div className="workspace-grid" style={gridStyle}>
          <section className="workspace-pane" aria-label="Workspace and Run Journal">
            {leftPane}
          </section>
          <ResizablePaneDivider
            label="Resize Workspace and Agent Run panes"
            ratio={leftPct / 100}
            onDeltaPx={adjustLeft}
          />
          <section className="workspace-pane" aria-label="Agent Run Stream">
            {centerPane}
          </section>
          <ResizablePaneDivider
            label="Resize Agent Run and Artifact Inspector panes"
            ratio={centerPct / 100}
            onDeltaPx={adjustCenter}
          />
          <section className="workspace-pane" aria-label="Artifact Inspector and Sandboxed Preview">
            {rightPane}
          </section>
        </div>
      </div>
    </div>
  );
}
