import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  dragGuard,
  hasExceededDragThreshold,
  type DragKind,
} from "../core/dragGuard";

export interface UsePointerDragOptions<TPayload, TTarget> {
  kind: DragKind;
  getOwnerId: (payload: TPayload, pointerId: number) => string;
  initialTarget: TTarget;
  onMove: (payload: TPayload, clientX: number, clientY: number) => TTarget;
  onDrop: (payload: TPayload, target: TTarget) => void;
  onCleanup?: () => void;
}

export interface UsePointerDragResult<TPayload, TElement extends HTMLElement> {
  draggingPayload: TPayload | null;
  suppressClickRef: { current: boolean };
  ghostRefCallback: (el: HTMLDivElement | null) => void;
  startPointerDown: (payload: TPayload, event: ReactPointerEvent<TElement>) => void;
  handlePointerMove: (event: ReactPointerEvent<TElement>) => void;
  handlePointerUp: (event: ReactPointerEvent<TElement>) => void;
}

interface PointerDragSession<TPayload, TTarget, TElement extends HTMLElement> {
  ownerId: string;
  pointerId: number;
  captureEl: TElement;
  payload: TPayload;
  startX: number;
  startY: number;
  active: boolean;
  target: TTarget;
}

/**
 * Shared Pointer Events drag lifecycle hook with threshold detection, global
 * DragGuard locking, pointer capture, ghost positioning via CSS variables,
 * click suppression, and Escape/blur/unmount cleanup safety nets.
 */
export function usePointerDrag<
  TPayload,
  TTarget,
  TElement extends HTMLElement = HTMLDivElement,
>(
  options: UsePointerDragOptions<TPayload, TTarget>,
): UsePointerDragResult<TPayload, TElement> {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [draggingPayload, setDraggingPayload] = useState<TPayload | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const ghostPosRef = useRef<{ x: number; y: number }>({ x: -9999, y: -9999 });
  const suppressClickRef = useRef(false);
  const sessionRef = useRef<PointerDragSession<TPayload, TTarget, TElement> | null>(
    null,
  );

  const cleanupDrag = useCallback(() => {
    const session = sessionRef.current;
    if (!session) {
      return;
    }
    const wasActive = session.active;
    if (session.captureEl.hasPointerCapture(session.pointerId)) {
      session.captureEl.releasePointerCapture(session.pointerId);
    }
    dragGuard.release(session.ownerId);
    sessionRef.current = null;
    setDraggingPayload(null);
    document.body.classList.remove("is-dragging-item");
    optionsRef.current.onCleanup?.();
    if (wasActive) {
      requestAnimationFrame(() => {
        suppressClickRef.current = false;
      });
    }
  }, []);

  useEffect(() => {
    const onBlur = () => {
      if (sessionRef.current?.active) {
        cleanupDrag();
      } else {
        sessionRef.current = null;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && sessionRef.current) {
        event.preventDefault();
        cleanupDrag();
      }
    };
    const onWindowPointerEnd = (event: PointerEvent) => {
      const session = sessionRef.current;
      if (session && session.pointerId === event.pointerId) {
        cleanupDrag();
      }
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerup", onWindowPointerEnd);
    window.addEventListener("pointercancel", onWindowPointerEnd);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerup", onWindowPointerEnd);
      window.removeEventListener("pointercancel", onWindowPointerEnd);
      if (sessionRef.current) {
        dragGuard.release(sessionRef.current.ownerId);
        sessionRef.current = null;
        document.body.classList.remove("is-dragging-item");
        optionsRef.current.onCleanup?.();
      }
    };
  }, [cleanupDrag]);

  const startPointerDown = useCallback(
    (payload: TPayload, event: ReactPointerEvent<TElement>) => {
      if (event.button !== 0 || dragGuard.isActive()) {
        return;
      }
      sessionRef.current = {
        ownerId: optionsRef.current.getOwnerId(payload, event.pointerId),
        pointerId: event.pointerId,
        captureEl: event.currentTarget,
        payload,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
        target: optionsRef.current.initialTarget,
      };
    },
    [],
  );

  const handlePointerMove = useCallback((event: ReactPointerEvent<TElement>) => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    if (!session.active) {
      if (
        !hasExceededDragThreshold(
          session.startX,
          session.startY,
          event.clientX,
          event.clientY,
        )
      ) {
        return;
      }
      if (!dragGuard.tryAcquire(optionsRef.current.kind, session.ownerId)) {
        sessionRef.current = null;
        return;
      }
      session.active = true;
      suppressClickRef.current = true;
      window.getSelection()?.removeAllRanges();
      session.captureEl.setPointerCapture(event.pointerId);
      document.body.classList.add("is-dragging-item");
      setDraggingPayload(session.payload);
    }

    const gx = Math.round(event.clientX + 12);
    const gy = Math.round(event.clientY + 12);
    ghostPosRef.current = { x: gx, y: gy };
    if (ghostRef.current) {
      ghostRef.current.style.setProperty("--drag-x", `${gx}px`);
      ghostRef.current.style.setProperty("--drag-y", `${gy}px`);
    }

    session.target = optionsRef.current.onMove(
      session.payload,
      event.clientX,
      event.clientY,
    );
  }, []);

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<TElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) {
        return;
      }

      if (!session.active) {
        sessionRef.current = null;
        return;
      }

      const { payload, target } = session;
      const isCancelled = event.type === "pointercancel";
      cleanupDrag();

      if (!isCancelled) {
        optionsRef.current.onDrop(payload, target);
      }
    },
    [cleanupDrag],
  );

  const ghostRefCallback = useCallback((el: HTMLDivElement | null) => {
    ghostRef.current = el;
    if (el) {
      el.style.setProperty("--drag-x", `${ghostPosRef.current.x}px`);
      el.style.setProperty("--drag-y", `${ghostPosRef.current.y}px`);
    }
  }, []);

  return {
    draggingPayload,
    suppressClickRef,
    ghostRefCallback,
    startPointerDown,
    handlePointerMove,
    handlePointerUp,
  };
}
