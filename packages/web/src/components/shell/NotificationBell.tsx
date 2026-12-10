/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import "./NotificationBell.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { describeGcertStatus, type GcertStatusInput } from "@isocan/core/failures";
import {
  NOTIFICATION_PEEK_MS,
  shouldPeekNotification,
} from "@isocan/core/voice-choreography";
import { useDismissOnOutside } from "../../lib/dismiss.ts";

/** One notification rendered inside the top-bar Bell (OS1 ADR 0362 R3). */
export interface BellNotification {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly kind?: "needs-you" | "attention" | "agent_question" | "error" | "auth" | "task-complete" | "info";
  readonly category?: string;
  readonly unread?: boolean;
  readonly peek?: boolean;
  readonly actionLabel?: string;
  readonly voiceSafe?: boolean;
}

export interface NotificationBellProps {
  /** Active notifications owned by the top-bar Bell. */
  notifications?: readonly BellNotification[];
  /** Optional corp-auth (`gcert`) health surfaced as an urgent Bell item with copyable recovery. */
  gcertStatus?: GcertStatusInput;
  /** Called when "Check connection" is clicked in the `gcert` recovery view. */
  onCheckConnection?: () => void;
  /** Called when a notification row or its primary action is activated. */
  onSelectNotification?: (id: string) => void;
  /** Called when a notification is dismissed. */
  onDismissNotification?: (id: string) => void;
  /** Peek duration in ms before an urgent item tucks into the Bell (default 5000 ms). */
  peekMs?: number;
}

const BELL_ICON = (
  <svg
    viewBox="0 0 16 16"
    width="15"
    height="15"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M4.2 6.6a3.8 3.8 0 0 1 7.6 0c0 3 1.2 4.1 1.6 4.6H2.6c.4-.5 1.6-1.6 1.6-4.6Z" />
    <path d="M6.4 13.1a1.7 1.7 0 0 0 3.2 0" />
  </svg>
);

/**
 * Single top-bar home for canvas notifications and corp-auth recovery
 * (OS1 ADR 0362 R3):
 * - Urgent `needs-you` / `auth` / `error` items peek below the Bell for ~5 s
 *   (pausing on hover) before tucking cleanly into the list.
 * - Routine completions (`task-complete` / `info`) increment the unread badge
 *   silently without peeking.
 * - Opening the Bell clears unread badges while keeping items until dismissed.
 */
export function NotificationBell({
  notifications = [],
  gcertStatus,
  onCheckConnection,
  onSelectNotification,
  onDismissNotification,
  peekMs = NOTIFICATION_PEEK_MS,
}: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(() => new Set());
  const [tuckedIds, setTuckedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [peekHovered, setPeekHovered] = useState(false);
  const [authCopied, setAuthCopied] = useState(false);

  const wrapRef = useDismissOnOutside<HTMLDivElement>(open, () => setOpen(false));

  const authHealth = useMemo(
    () => (gcertStatus ? describeGcertStatus(gcertStatus) : null),
    [gcertStatus],
  );
  const authItem = useMemo<BellNotification | null>(() => {
    if (!authHealth || authHealth.level === "ok") return null;
    return {
      id: `auth:${authHealth.level}`,
      title: authHealth.headline,
      detail: authHealth.detail,
      kind: "auth",
      unread: true,
      peek: true,
    };
  }, [authHealth]);

  const items = useMemo<readonly BellNotification[]>(
    () => (authItem ? [authItem, ...notifications] : notifications),
    [authItem, notifications],
  );

  const unreadCount = useMemo(
    () => items.filter((item) => item.unread !== false && !readIds.has(item.id)).length,
    [items, readIds],
  );

  const peekItem = useMemo(
    () =>
      open
        ? null
        : items.find(
            (item) =>
              item.unread !== false &&
              !readIds.has(item.id) &&
              !tuckedIds.has(item.id) &&
              shouldPeekNotification(item),
          ) ?? null,
    [items, open, readIds, tuckedIds],
  );

  const peekIdRef = useRef<string | null>(null);
  peekIdRef.current = peekItem?.id ?? null;

  useEffect(() => {
    if (!peekItem || peekHovered || peekMs <= 0) return;
    const id = peekItem.id;
    const timer = setTimeout(() => {
      setTuckedIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        return next;
      });
    }, peekMs);
    return () => clearTimeout(timer);
  }, [peekItem, peekHovered, peekMs]);

  function toggleOpen(): void {
    setOpen((prev) => {
      const next = !prev;
      if (next && items.length > 0) {
        setReadIds((seen) => {
          const updated = new Set(seen);
          for (const item of items) updated.add(item.id);
          return updated;
        });
      }
      return next;
    });
  }

  async function copyGcertCommand(): Promise<void> {
    if (!authHealth) return;
    try {
      await navigator.clipboard?.writeText(authHealth.command);
      setAuthCopied(true);
    } catch {
      setAuthCopied(false);
    }
  }

  // Keep the top bar quiet when there is nothing to show.
  if (items.length === 0 && !open) {
    return null;
  }

  return (
    <div className="shell-bell-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`shell-bell-trigger${authHealth && authHealth.level !== "ok" ? " has-auth-warning" : ""}`}
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-unread={unreadCount}
        data-auth-level={authHealth && authHealth.level !== "ok" ? authHealth.level : undefined}
        onClick={toggleOpen}
      >
        {BELL_ICON}
        {unreadCount > 0 && <span className="shell-bell-badge">{unreadCount}</span>}
      </button>

      {peekItem && (
        <div
          className="shell-bell-peek"
          role="status"
          aria-live="polite"
          data-peek-id={peekItem.id}
          onMouseEnter={() => setPeekHovered(true)}
          onMouseLeave={() => setPeekHovered(false)}
        >
          <button
            type="button"
            className="shell-bell-peek-body"
            onClick={() => {
              if (peekItem.id.startsWith("auth:")) {
                toggleOpen();
              } else {
                onSelectNotification?.(peekItem.id);
              }
            }}
          >
            <span className="shell-bell-row-title">{peekItem.title}</span>
            {peekItem.detail && <span className="shell-bell-row-detail">{peekItem.detail}</span>}
          </button>
          <button
            type="button"
            className="shell-bell-dismiss"
            aria-label={`Tuck ${peekItem.title}`}
            onClick={() =>
              setTuckedIds((prev) => {
                const next = new Set(prev);
                next.add(peekItem.id);
                return next;
              })
            }
          >
            ×
          </button>
        </div>
      )}

      {open && (
        <div className="shell-bell-popover" role="dialog" aria-label="Notifications">
          <header className="shell-bell-header">
            <span>Notifications</span>
            <span className="shell-bell-count">{items.length}</span>
          </header>

          {authHealth && authHealth.level !== "ok" && (
            <div className="shell-bell-auth shell-auth-popover" data-level={authHealth.level}>
              <div className="shell-bell-row-title">{authHealth.headline}</div>
              <p className="shell-auth-detail">{authHealth.detail}</p>
              <div className="shell-auth-cmd-row">
                <code>{authHealth.command}</code>
                <button type="button" className="btn quiet" onClick={() => void copyGcertCommand()}>
                  {authCopied ? "Copied" : "Copy"}
                </button>
                {onCheckConnection && (
                  <button type="button" className="btn primary" onClick={onCheckConnection}>
                    Check connection
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="shell-bell-list">
            {notifications.length === 0 && !authItem ? (
              <p className="shell-bell-empty">Nothing waiting on you right now.</p>
            ) : (
              notifications.map((note) => (
                <div key={note.id} className="shell-bell-row" data-notification-id={note.id}>
                  <button
                    type="button"
                    className="shell-bell-row-main"
                    onClick={() => onSelectNotification?.(note.id)}
                  >
                    <span className="shell-bell-row-title">{note.title}</span>
                    {note.detail && <span className="shell-bell-row-detail">{note.detail}</span>}
                  </button>
                  {note.actionLabel && (
                    <button
                      type="button"
                      className="btn quiet shell-bell-row-action"
                      onClick={() => onSelectNotification?.(note.id)}
                    >
                      {note.actionLabel}
                    </button>
                  )}
                  {onDismissNotification && (
                    <button
                      type="button"
                      className="shell-bell-dismiss"
                      aria-label={`Dismiss ${note.title}`}
                      onClick={() => onDismissNotification(note.id)}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default NotificationBell;
