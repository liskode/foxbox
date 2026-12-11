// Visionneuse d'une copie scannée (élève : sa copie ; professeur : n'importe quelle copie de son évaluation).
// Pages dessinées dans l'appli (fonctionne aussi sur iPhone, où Safari affiche mal les PDF intégrés),
// à partir d'un lien temporaire ; bouton de téléchargement.
import { useEffect, useState } from 'react';
import { copyUrl, openPdf, pageImage } from '../lib/copies';
import { Icon } from './Icon';

// Pages de la copie, dessinées une à une à partir d'un lien temporaire
function useCopyPages(path: string, maxWidth: number) {
  const [pages, setPages] = useState<string[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let stop = false;
    const urls: string[] = [];
    (async () => {
      try {
        const res = await fetch(await copyUrl(path));
        if (!res.ok) throw new Error('copie introuvable ou pas encore publiée');
        const pdf = await openPdf(await res.arrayBuffer());
        setTotal(pdf.numPages);
        const width = Math.min(1400, Math.round(Math.min(window.innerWidth, maxWidth) * (window.devicePixelRatio || 1)));
        for (let i = 0; i < pdf.numPages && !stop; i++) {
          const u = await pageImage(pdf, i, width);
          urls.push(u);
          if (!stop) setPages([...urls]);
        }
      } catch (e) {
        if (!stop) setErr((e as Error).message);
      }
    })();
    return () => {
      stop = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [path, maxWidth]);
  return { pages, total, err, setErr };
}

function PageList({ pages, total, err }: { pages: string[]; total: number | null; err: string }) {
  return (
    <>
      {err && <div className="notice">{err}</div>}
      {!err && total === null && <div className="muted">Ouverture de la copie…</div>}
      {pages.map((u, i) => (
        <img key={i} src={u} alt={`Page ${i + 1}`} style={{ width: '100%', background: '#fff', boxShadow: '0 2px 8px #0002' }} />
      ))}
      {total !== null && pages.length < total && !err && <div className="muted small">Page {pages.length + 1} / {total}…</div>}
    </>
  );
}

// Copie affichée dans la page, à côté du barème d'autocorrection (ordinateur, iPad)
export function CopyBeside({ path }: { path: string }) {
  const { pages, total, err } = useCopyPages(path, 700);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <b className="small">Ma copie</b>
      <PageList pages={pages} total={total} err={err} />
    </div>
  );
}

export function CopyViewer({ path, title, fileName, hint, onClose }: { path: string; title: string; fileName: string; hint?: string; onClose: () => void }) {
  const { pages, total, err, setErr } = useCopyPages(path, 900);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const download = async () => {
    try {
      window.location.href = await copyUrl(path, fileName);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 150, background: 'var(--paper, #fff)', display: 'flex', flexDirection: 'column' }}>
      <div className="spread" style={{ padding: '8px 16px', borderBottom: '1px solid var(--muted-line)', gap: 8, flexWrap: 'wrap' }}>
        <b>{title}</b>
        <span className="row" style={{ gap: 8 }}>
          <button className="btn primary small" onClick={download}>
            <Icon name="download" size={16} /> Télécharger
          </button>
          <button className="btn small" onClick={onClose}>
            Fermer
          </button>
        </span>
      </div>
      <div style={{ overflow: 'auto', flex: 1, padding: 16, background: 'var(--muted-line, #eee)' }}>
        <div className="stack" style={{ maxWidth: 900, margin: '0 auto', gap: 16 }}>
          {hint && <div className="notice">{hint}</div>}
          <PageList pages={pages} total={total} err={err} />
        </div>
      </div>
    </div>
  );
}
