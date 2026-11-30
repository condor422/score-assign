import { useEffect, useRef, useState } from 'react';
import { helpContent, type HelpTopic } from '../lib/help';

/** A floating "?" button that opens help for the current page in a side panel. */
export function HelpButton({ topic }: { topic: HelpTopic }): JSX.Element {
  const [open, setOpen] = useState(false);
  const entry = helpContent[topic];
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Modal panel: focus starts on the close button, Tab stays inside the
  // panel, and focus returns to the "?" button when it closes.
  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panelRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panelRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      trigger?.focus();
    };
  }, [open]);

  useEffect(() => setOpen(false), [topic]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="fixed bottom-5 right-5 z-40 grid h-11 w-11 place-items-center rounded-full border-2 border-gold bg-maroon text-lg font-bold text-champagne shadow-lg hover:bg-maroon/90"
        aria-label={`Help: ${entry.title}`}
        aria-expanded={open}
        title="Help"
        onClick={() => setOpen((v) => !v)}
      >
        ?
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-labelledby="help-title">
          <button
            type="button"
            tabIndex={-1}
            className="absolute inset-0 cursor-default bg-charcoal/30"
            aria-label="Close help"
            onClick={() => setOpen(false)}
          />
          <aside ref={panelRef} className="relative flex h-full w-full max-w-md flex-col bg-ivory shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b-2 border-gold bg-maroon px-5 py-4 text-ivory">
              <div>
                <p className="text-xs uppercase tracking-wide text-champagne/80">Help</p>
                <h2 id="help-title" className="text-lg font-semibold">
                  {entry.title}
                </h2>
              </div>
              <button
                ref={closeRef}
                type="button"
                className="rounded px-2 text-2xl leading-none text-champagne hover:bg-white/10"
                aria-label="Close help"
                onClick={() => setOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-sm text-charcoal">
              <p className="text-slate-700">{entry.summary}</p>
              {entry.sections.map((section) => (
                <section key={section.heading}>
                  <h3 className="mb-1 font-semibold text-maroon">{section.heading}</h3>
                  <div className="space-y-2 text-slate-700">
                    {section.body.map((paragraph) => (
                      <p key={paragraph}>{paragraph}</p>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}
