/**
 * Prints card images at their real size (85.6 × 54 mm), up to 10 on an A4 page. Rendered straight under
 * <body> so the print stylesheet can hide everything else.
 */
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './Referrals.css';

export default function PrintCards({ images, onDone }) {
  const loaded = useRef(0);

  useEffect(() => {
    const finish = () => onDone?.();
    window.addEventListener('afterprint', finish);
    return () => window.removeEventListener('afterprint', finish);
  }, [onDone]);

  const onLoad = () => {
    loaded.current += 1;
    if (loaded.current === images.length) window.setTimeout(() => window.print(), 50);
  };

  if (!images?.length) return null;
  return createPortal(
    <div className="ref-print-sheet" aria-hidden="true">
      {images.map((src, i) => <img key={i} src={src} alt="" onLoad={onLoad} />)}
    </div>,
    document.body,
  );
}
