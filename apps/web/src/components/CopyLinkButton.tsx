import { useEffect, useRef, useState } from 'react';

interface CopyLinkButtonProps {
  url: string;
  label?: string;
}

function fallbackCopy(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export function CopyLinkButton({ url, label = 'Copy registration link' }: CopyLinkButtonProps): JSX.Element {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const handleClick = async (): Promise<void> => {
    let ok = true;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      ok = fallbackCopy(url);
    }
    if (!ok) {
      window.prompt('Copy this link:', url);
      return;
    }
    setCopied(true);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button type="button" className="btn-secondary inline-grid" onClick={() => void handleClick()}>
      <span className={copied ? 'invisible [grid-area:1/1]' : '[grid-area:1/1]'}>{label}</span>
      <span className={copied ? '[grid-area:1/1]' : 'invisible [grid-area:1/1]'}>Copied!</span>
    </button>
  );
}
