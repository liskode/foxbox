// Réglages : ce qu'on modifie rarement (emploi du temps, classes et élèves, couleurs, compétences, compte).
import { askForm, alertBox } from '../../components/Dialog';
import { toast } from '../../components/Toast';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAuth } from '../../lib/auth';
import { db, uid, fileBlob, type Teacher } from '../../lib/db';
import { DEFAULT_RELATIONS, shareTeacherProfile } from '../../lib/relations';
import { resizeImage } from '../../lib/photos';
import { usePhoto } from '../../components/Avatar';
import { Groups } from './Groups';
import { DEFAULT_ORIGINS, loadOrigins, type Origin } from '../../lib/cardCodes';
import { Icon } from '../../components/Icon';
import { PeriodsPanel } from '../../components/PeriodsPanel';
import { CopiesSettings } from '../../components/CopiesSettings';
import { DemoSettings } from '../../components/DemoSettings';
import { GradeColorsEditor } from '../../components/GradeColorsEditor';
import { usePfAdmin } from '../../lib/physifoxAdmin';
import { setPfSiteOpen, usePfSiteOpen } from '../../lib/physifoxSite';
import { DEFAULT_TICKET_TEXT, TICKET_SLOT } from './Tickets';

export function Settings() {
  const { session, logout } = useAuth();
  const me = useLiveQuery(() => db.teachers.get(session!.id), [session?.id]);
  const links = [
    ['/prof/edt', 'Emploi du temps et calendrier', 'calendar', 'PDF Pronote, semaines A / B, vacances, jours de présence, cours hors progression'],
    ['/prof/competences', 'Référentiel de compétences', 'target', 'RES, ANA, REA, VAL, COM et leurs sous-compétences'],
    ['/prof/salles', 'Salles', 'seat', 'Disposition des places, pour les plans de classe'],
  ];
  return (
    <div className="page stack">
      <h1 className="title" style={{ margin: 0 }}>
        Réglages
      </h1>
      <div className="grid3">
        {links.map(([to, title, icon, sub]) => (
          <Link key={to} to={to} className="panel strong stack" style={{ gap: 4 }}>
            <b className="row" style={{ gap: 8 }}>
              <Icon name={icon} /> {title}
            </b>
            <span className="small muted">{sub}</span>
          </Link>
        ))}
      </div>
      <PeriodsPanel />
      <CopiesSettings />
      <ModulesPanel />
      <OriginsPanel />
      <GradeColorsEditor />
      <DemoSettings />
      <TicketTextPanel />
      <Groups embedded />
      <div className="panel spread">
        <span>
          Connecté : <b>{me?.name ?? me?.login}</b>
        </span>
        <button className="btn ghost" onClick={logout}>
          Se déconnecter
        </button>
      </div>
    </div>
  );
}

// Origines des flashcards (2 lettres dans le code, ex. 43MM-012)
function OriginsPanel() {
  const { session } = useAuth();
  const origins = useLiveQuery(() => loadOrigins(session!.id), [session?.id], DEFAULT_ORIGINS);
  const save = (list: Origin[]) => db.teachers.update(session!.id, { origins: list });
  return (
    <div className="panel stack" style={{ gap: 8 }}>
      <h3 className="panel-title"><Icon name="tag" size={16} /> Origines des flashcards</h3>
      <span className="small muted">
        Code des flashcards : niveau + thème + origine + numéro, ex. <span className="code">43MM-012</span> (4e, Énergie, origine MM, n° 12). Niveau 9 /
        thème 9 = transversal ; niveau 0 = Terminale.
      </span>
      {origins.map((o, i) => (
        <div key={i} className="row" style={{ gap: 8 }}>
          <span className="code" style={{ width: 40 }}>
            {o.code}
          </span>
          <input
            defaultValue={o.name}
            placeholder="Nom complet"
            onBlur={(e) => save(origins.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
            style={{ width: 260 }}
          />
        </div>
      ))}
      <div>
        <button
          className="btn small"
          onClick={async () => {
            const r = await askForm('Nouvelle origine de flashcards', [
              { key: 'code', label: 'Code (2 lettres)', placeholder: 'MM' },
              { key: 'name', label: 'Nom complet', placeholder: 'Mme Dupont – cours de 4e', optional: true },
            ]);
            if (!r) return;
            const code = r.code.toUpperCase();
            if (!/^[A-Z]{2}$/.test(code)) return alertBox('Le code doit faire exactement 2 lettres.');
            if (origins.some((o) => o.code === code)) return alertBox('Ce code existe déjà.');
            save([...origins, { code, name: r.name }]);
          }}
        >
          + Ajouter une origine
        </button>
      </div>
    </div>
  );
}

// Modules facultatifs : n'apparaissent que pour les professeurs qui les activent
function ModulesPanel() {
  const { session } = useAuth();
  const me = useLiveQuery(() => db.teachers.get(session!.id), [session?.id]);
  const pfAdmin = usePfAdmin(session?.id);
  const siteOpen = usePfSiteOpen();
  if (!me) return null;
  return (
    <div className="panel stack" style={{ gap: 8 }}>
      <h3 className="panel-title">Modules</h3>
      {pfAdmin && (
        <>
          <label className="row" style={{ gap: 8, fontWeight: 700 }}>
            <input
              type="checkbox"
              checked={!!me.modules?.physifox}
              onChange={(e) => db.teachers.update(me.id, { modules: { ...(me.modules ?? {}), physifox: e.target.checked } })}
            />
            Physifox
          </label>
          <span className="small muted">Ajoute « Physifox » au menu : gestion du site public de cours.</span>
          <label className="row" style={{ gap: 8, fontWeight: 700 }}>
            <input
              type="checkbox"
              checked={!!siteOpen}
              disabled={siteOpen === null}
              onChange={async (e) => {
                const v = e.target.checked;
                try {
                  await setPfSiteOpen(v);
                  toast(v ? 'Site Physifox ouvert au public' : 'Site Physifox fermé au public', { undo: () => setPfSiteOpen(!v) });
                } catch (err) {
                  alertBox((err as Error).message);
                }
              }}
            />
            Site public Physifox ouvert
          </label>
          <span className="small muted">Décoché : les visiteurs voient « Bientôt de retour » et ne peuvent plus lire les cours ni les flashcards. Vous seul continuez à tout voir.</span>
        </>
      )}
      <label className="row" style={{ gap: 8, fontWeight: 700 }}>
        <input
          type="checkbox"
          checked={!!me.modules?.soutien}
          onChange={(e) => db.teachers.update(me.id, { modules: { ...(me.modules ?? {}), soutien: e.target.checked } })}
        />
        Soutien scolaire
      </label>
      <span className="small muted">
        Élèves suivis en dehors de vos classes (un ou plusieurs, dans une ou plusieurs matières) : séances, programme, documents, flashcards, règlements,
        espaces élève et parents, messages. Ajoute « Soutien » au menu.
      </span>
      {me.modules?.soutien && (
        <div className="stack" style={{ gap: 8, marginTop: 8 }}>
          <b className="small">Coordonnées imprimées sur les relevés et attestations</b>
          <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
            <input
              placeholder={`Nom (${me.name})`}
              defaultValue={me.tutorProfile?.name ?? ''}
              onBlur={(e) => db.teachers.update(me.id, { tutorProfile: { ...(me.tutorProfile ?? {}), name: e.target.value.trim() || undefined } })}
            />
            <input
              placeholder="SIRET / n° de déclaration"
              defaultValue={me.tutorProfile?.siret ?? ''}
              onBlur={(e) => db.teachers.update(me.id, { tutorProfile: { ...(me.tutorProfile ?? {}), siret: e.target.value.trim() || undefined } })}
            />
          </div>
          <textarea
            placeholder="Adresse"
            defaultValue={me.tutorProfile?.address ?? ''}
            onBlur={(e) => db.teachers.update(me.id, { tutorProfile: { ...(me.tutorProfile ?? {}), address: e.target.value.trim() || undefined } })}
            style={{ fontFamily: 'var(--font)', minHeight: 60, maxWidth: 480 }}
          />
        </div>
      )}
      {me.modules?.soutien && <MessagesProfile />}
      <label className="row" style={{ gap: 8, fontWeight: 700, marginTop: 8 }}>
        <input type="checkbox" checked={me.notifyEmail !== false} onChange={(e) => db.teachers.update(me.id, { notifyEmail: e.target.checked })} />
        M'avertir par e-mail des nouveaux messages des élèves et des parents
      </label>
    </div>
  );
}

// Messages du soutien : photo ou logo du professeur, interlocuteurs de la famille et leur code (rond à côté des messages)
function MessagesProfile() {
  const { session } = useAuth();
  const me = useLiveQuery(() => db.teachers.get(session!.id), [session?.id]);
  const url = usePhoto(me?.photoId);
  if (!me) return null;
  const relations = me.relations ?? DEFAULT_RELATIONS;
  const save = async (patch: Partial<Teacher>) => {
    await db.teachers.update(me.id, patch);
    await shareTeacherProfile(me.id);
  };
  return (
    <div className="stack" style={{ gap: 8, marginTop: 8 }}>
      <b className="small">Dans les messages</b>
      <div className="row" style={{ gap: 10 }}>
        <span className="msg-badge" style={{ width: 40, height: 40 }}>
          {url ? <img src={url} alt="" /> : (me.name || '?').slice(0, 2).toUpperCase()}
        </span>
        <label className="btn small">
          <Icon name="camera" size={15} /> {me.photoId ? 'Changer ma photo ou mon logo' : 'Ajouter ma photo ou mon logo'}
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const id = uid();
              await db.media.put({ id, name: f.name || 'photo.jpg', blob: await resizeImage(await fileBlob(f), 200) });
              await save({ photoId: id });
              e.target.value = '';
            }}
          />
        </label>
        {me.photoId && (
          <button className="btn small ghost" onClick={() => save({ photoId: undefined })}>
            Retirer
          </button>
        )}
        <span className="small muted">Vue par l'élève et les parents à côté de vos messages.</span>
      </div>
      <span className="small muted">Interlocuteurs de la famille : le code apparaît dans un rond à côté de leurs messages.</span>
      <div className="row" style={{ gap: 8 }}>
        {relations.map((r, i) => (
          <span key={i} className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
            <input
              defaultValue={r.label}
              aria-label="Interlocuteur"
              style={{ width: 110 }}
              onBlur={(e) => e.target.value.trim() && e.target.value !== r.label && save({ relations: relations.map((x, j) => (j === i ? { ...x, label: e.target.value.trim() } : x)) })}
            />
            <input
              defaultValue={r.code}
              aria-label="Code"
              maxLength={3}
              style={{ width: 48, textAlign: 'center', fontWeight: 800 }}
              onBlur={(e) => e.target.value.trim() && e.target.value !== r.code && save({ relations: relations.map((x, j) => (j === i ? { ...x, code: e.target.value.trim() } : x)) })}
            />
            <button className="btn small ghost" title="Retirer" onClick={() => save({ relations: relations.filter((_, j) => j !== i) })}>
              <Icon name="x" size={13} />
            </button>
          </span>
        ))}
        <button className="btn small" onClick={() => save({ relations: [...relations, { label: 'Autre', code: 'A' }] })}>
          <Icon name="plus" size={15} /> Ajouter
        </button>
      </div>
    </div>
  );
}

// Texte des fiches identifiants imprimées pour les élèves
function TicketTextPanel() {
  const { session } = useAuth();
  const me = useLiveQuery(() => db.teachers.get(session!.id), [session?.id]);
  if (!me) return null;
  return (
    <div className="panel stack" style={{ gap: 8 }}>
      <h3 className="panel-title">
        <Icon name="print" size={16} /> Fiches identifiants
      </h3>
      <span className="small muted">
        Texte imprimé sur l'étiquette de chaque élève (page « Fiches identifiants » d'une classe). Écrivez {TICKET_SLOT} là où doivent apparaître son identifiant et son mot de passe.
      </span>
      <textarea
        key={me.ticketText ?? ''}
        defaultValue={me.ticketText?.trim() || DEFAULT_TICKET_TEXT}
        onBlur={(e) => {
          const v = e.target.value.trim();
          db.teachers.update(me.id, { ticketText: !v || v === DEFAULT_TICKET_TEXT ? undefined : v });
        }}
        style={{ fontFamily: 'var(--font)', minHeight: 96, maxWidth: 640 }}
      />
      <div className="row">
        <button className="btn ghost small" onClick={() => db.teachers.update(me.id, { ticketText: undefined })}>
          Revenir au texte d'origine
        </button>
        <span className="small muted">Enregistré en quittant le champ.</span>
      </div>
    </div>
  );
}
