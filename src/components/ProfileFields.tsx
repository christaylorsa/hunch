// Profile building blocks shared by first-time setup and the Edit profile modal:
// live username check, photo upload (resized in the browser), sticker + colour picker, bio box.
import { useEffect, useRef, useState } from 'react';
import { AVATARS, STICKERS } from '../../shared/game.ts';
import { request } from '../lib/socket.ts';
import { toast, useStore } from '../lib/store.ts';
import { sfx } from '../lib/fx.ts';

export const BIO_MAX = 160;

const cleanHandle = (s: string) => s.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16);

export type HandleState = { state: 'idle' | 'checking' | 'ok' | 'bad'; reason: string };

/** Debounced availability check against the server. */
export function useHandleCheck(handle: string): HandleState {
  const [st, setSt] = useState<HandleState>({ state: 'idle', reason: '' });
  useEffect(() => {
    if (handle.length < 3) {
      setSt({ state: handle ? 'bad' : 'idle', reason: handle ? '3–16 letters, numbers or _' : '' });
      return;
    }
    setSt({ state: 'checking', reason: '' });
    let live = true;
    const t = setTimeout(() => {
      request<{ ok: boolean; reason: string }>({ t: 'profile:check', handle })
        .then((r) => live && setSt({ state: r.ok ? 'ok' : 'bad', reason: r.reason }))
        .catch(() => live && setSt({ state: 'idle', reason: '' }));
    }, 280);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [handle]);
  return st;
}

export function HandleInput({ value, onChange, check, onEnter, autoFocus }: { value: string; onChange: (v: string) => void; check: HandleState; onEnter?: () => void; autoFocus?: boolean }) {
  const taken = check.state === 'bad' && /taken/i.test(check.reason);
  const ideas = taken ? [`${value.slice(0, 13)}_${Math.floor(Math.random() * 90 + 10)}`, `${value.slice(0, 13)}sol`, `the${value.slice(0, 13)}`].map(cleanHandle) : [];
  return (
    <div className="field">
      <div className={`handle-in ${check.state}`}>
        <span className="at">@</span>
        <input
          className="input input-big"
          value={value}
          maxLength={16}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="username"
          aria-label="Username"
          aria-invalid={check.state === 'bad'}
          aria-describedby="handle-status"
          autoFocus={autoFocus}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onChange(cleanHandle(e.target.value))}
          onKeyDown={(e) => e.key === 'Enter' && onEnter?.()}
        />
        <span className="state" aria-hidden>
          {check.state === 'ok' ? '✓' : check.state === 'bad' ? '✕' : check.state === 'checking' ? <span className="spin" /> : ''}
        </span>
      </div>
      <div id="handle-status" className={`handle-status ${check.state}`} role="status">
        {check.state === 'ok' ? `@${value} is yours` : check.state === 'bad' ? check.reason : check.state === 'checking' ? 'Checking…' : '3–16 letters, numbers or _'}
      </div>
      {ideas.length > 0 && (
        <div className="handle-ideas">
          {ideas.map((h) => (
            <button key={h} type="button" className="chip" onClick={() => onChange(h)}>
              @{h}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Centre-crops to a square and shrinks to 320px, so uploads are ~20 KB and EXIF rotation is baked in. */
export async function toAvatarData(file: File): Promise<string> {
  if (!/^image\//.test(file.type)) throw new Error('That is not a picture');
  if (file.size > 20 * 1024 * 1024) throw new Error('That picture is over 20 MB');
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error('This browser cannot open that picture. Try a JPG or PNG');
  }
  const S = 320;
  const side = Math.min(bmp.width, bmp.height);
  if (side < 32) throw new Error('That picture is too small');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, S, S);
  bmp.close();
  let url = canvas.toDataURL('image/webp', 0.86);
  if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', 0.88); // older Safari cannot write WebP
  return url;
}

/** Big preview circle: photo if there is one, otherwise the sticker emoji on its colour. */
export function AvatarPreview({ photo, avatar, color, size = 128, busy = false }: { photo: string | null; avatar: string; color: string; size?: number; busy?: boolean }) {
  return (
    <span className={`av av-xl${busy ? ' busy' : ''}`} style={{ ['--s' as string]: `${size}px`, background: color }}>
      {photo ? <img src={photo} alt="" /> : avatar}
    </span>
  );
}

/**
 * Upload / remove a photo, or pick a sticker and colour. Uploads go straight to the server; picking a
 * sticker while a photo is set takes the photo down so the sticker shows.
 */
export function PicturePicker({ avatar, color, onAvatar, onColor }: { avatar: string; color: string; onAvatar: (a: string) => void; onColor: (c: string) => void }) {
  const photo = useStore((s) => s.me?.photo ?? null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const data = await toAvatarData(file);
      await request({ t: 'profile:photo', data }, 20000);
      sfx('pop');
    } catch (e) {
      toast({ kind: 'error', title: 'Picture not saved', body: (e as Error).message });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const removePhoto = async () => {
    setBusy(true);
    try {
      await request({ t: 'profile:photo', data: null });
    } catch (e) {
      toast({ kind: 'error', title: 'Could not remove it', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const pickSticker = (a: string) => {
    onAvatar(a);
    if (photo) removePhoto();
  };

  return (
    <div className="pic-pick">
      <div
        className={`pic-drop${drag ? ' drag' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          upload(e.dataTransfer.files[0]);
        }}
      >
        <AvatarPreview photo={photo} avatar={avatar} color={color} busy={busy} />
        <div className="pic-actions">
          <button type="button" className="btn btn-cream" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? 'Saving…' : photo ? 'Change photo' : 'Upload a photo'}
          </button>
          {photo && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={removePhoto}>
              Remove photo
            </button>
          )}
          <span className="fine-l">or drop one here · JPG, PNG or WebP</span>
        </div>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/*" hidden onChange={(e) => upload(e.target.files?.[0])} />
      </div>
      <div className="field">
        <span className="label">{photo ? 'Or use a sticker' : 'Or pick a sticker'}</span>
        <div className="av-pick">
          {AVATARS.slice(0, 16).map((a) => (
            <button key={a} type="button" className={!photo && avatar === a ? 'on' : ''} onClick={() => pickSticker(a)} aria-label={`Sticker ${a}`}>
              {a}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="label">Colour</span>
        <div className="swatches">
          {STICKERS.map((c) => (
            <button key={c} type="button" className={color === c ? 'on' : ''} style={{ background: c }} onClick={() => onColor(c)} aria-label={`Colour ${c}`} />
          ))}
        </div>
      </div>
    </div>
  );
}

export const BIO_IDEAS = ['Calls football upsets for fun 🏟️', 'Mostly wrong about crypto. Loudly.', 'Here for the bubbles 🫧', 'Will bet on anything with a deadline ⏳'];

export function BioInput({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const n = [...value].length;
  return (
    <div className="field">
      <div className="bio-box">
        <textarea
          className="input"
          rows={4}
          value={value}
          placeholder="What do you call best? Footy, crypto, your mate's love life…"
          aria-label="Bio"
          autoFocus={autoFocus}
          onChange={(e) => onChange([...e.target.value].slice(0, BIO_MAX).join(''))}
        />
        <span className={`bio-count mono${n > BIO_MAX - 20 ? ' near' : ''}`}>
          {n}/{BIO_MAX}
        </span>
      </div>
      <div className="handle-ideas">
        {BIO_IDEAS.map((b) => (
          <button key={b} type="button" className="chip" onClick={() => onChange(b)}>
            {b}
          </button>
        ))}
      </div>
    </div>
  );
}
