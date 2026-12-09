// Picto « ? » : courte explication des trois types de notation (normale, bonus, formative)
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

export function KindHelp({ forStudent = false }: { forStudent?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 8, top: 0 });
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const hide = () => setOpen(false);
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', hide, true);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', hide, true);
    };
  }, [open]);
  const ta = forStudent ? 'ta' : 'sa';
  return (
    <span ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        className="btn small ghost"
        style={{ padding: '0 4px', minHeight: 0, lineHeight: 1 }}
        aria-label="Que veulent dire normale, bonus et formative ?"
        title="Normale, bonus, formative : explication"
        onClick={(e) => {
          e.preventDefault();
          // Bulle placée dans l'écran (position fixe), même au bord droit d'un téléphone
          const r = e.currentTarget.getBoundingClientRect();
          const w = Math.min(320, window.innerWidth - 16);
          setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), top: r.bottom + 4 });
          setOpen(!open);
        }}
      >
        <Icon name="help" size={16} />
      </button>
      {open && (
        <div
          className="panel pop stack small"
          style={{ position: 'fixed', zIndex: 50, top: pos.top, left: pos.left, width: 'min(320px, calc(100vw - 16px))', gap: 8, fontWeight: 400, textAlign: 'left', whiteSpace: 'normal' }}
        >
          <div>
            <b>Normale</b> : compte toujours dans la moyenne, avec son coefficient.
          </div>
          <div>
            <b>Bonus</b> : ne compte que si elle améliore {ta} moyenne de la période. On part de la moyenne des notes normales ; les bonus sont pris du
            meilleur au moins bon, et chacun compte s'il est strictement au-dessus de la moyenne du moment (recalculée après chaque bonus). Dès qu'un bonus
            ne l'est pas, lui et les suivants ne comptent pas. Sans aucune note normale, tous les bonus comptent.
          </div>
          <div>
            <b>Formative</b> : ne compte jamais dans la moyenne ; elle sert à voir où {forStudent ? "tu en es" : "l'élève en est"}.
          </div>
        </div>
      )}
    </span>
  );
}
