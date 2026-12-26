import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  WORLD_COUNTRIES,
  WORLD_COUNTRY_BY_CODE,
} from '../../../../shared/music-world-map';
import {
  autoFillArtistCountries,
  setArtistCountry,
  useArtistCountryCode,
} from '@/lib/artist-country-store';

export function ArtistCountryPickerModal({
  artist,
  currentCode,
  onClose,
}: {
  artist: string;
  currentCode: string | null;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoMsg, setAutoMsg] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return WORLD_COUNTRIES;
    return WORLD_COUNTRIES.filter(
      c =>
        c.nameVi.toLocaleLowerCase().includes(q) ||
        c.nameEn.toLocaleLowerCase().includes(q) ||
        c.code.toLocaleLowerCase().includes(q),
    );
  }, [query]);

  const choose = (code: string | null) => {
    setArtistCountry(artist, code);
    onClose();
  };

  const handleAutoLookup = async () => {
    setAutoBusy(true);
    setAutoMsg(null);
    try {
      const res = await autoFillArtistCountries([artist]);
      if (res.matched.length > 0) {
        const code = res.matched[0].countryCode;
        const meta = WORLD_COUNTRY_BY_CODE[code];
        setAutoMsg(`Đã tìm thấy: ${meta ? `${meta.flag} ${meta.nameVi}` : code}`);
        setTimeout(() => onClose(), 450);
      } else {
        setAutoMsg('Không tìm thấy mã quốc gia xác thực trên MusicBrainz — hãy chọn thủ công bên dưới.');
      }
    } catch {
      setAutoMsg('Không kết nối được MusicBrainz.');
    } finally {
      setAutoBusy(false);
    }
  };

  return createPortal(
    <div
      className="emotion-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Chọn quốc gia cho ${artist}`}
      onClick={onClose}
    >
      <div className="emotion-modal world-country-modal" onClick={e => e.stopPropagation()}>
        <div className="emotion-modal-head">
          <div>
            <strong>Quốc gia xuất xứ · {artist}</strong>
            <div className="emotion-modal-sub">
              Chỉ dùng dữ liệu xác nhận / chỉnh tay · không tự đoán theo tên hay thể loại
            </div>
          </div>
          <button type="button" className="emotion-modal-close" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="memory-anchors-toolbar">
          <input
            type="search"
            className="memory-search-input"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Tìm tên nước hoặc mã ISO (VD: FI, Phần Lan)..."
            autoFocus
          />
          <button
            type="button"
            className="memory-create-btn"
            disabled={autoBusy}
            onClick={() => void handleAutoLookup()}
          >
            {autoBusy ? 'Đang tìm…' : 'Tự tìm'}
          </button>
        </div>
        {autoMsg && <div className="memory-sync-hint">{autoMsg}</div>}

        <div className="world-country-list">
          <button
            type="button"
            className={'world-country-opt' + (!currentCode ? ' is-selected' : '')}
            onClick={() => choose(null)}
          >
            <span>Chưa xác định</span>
            <span className="world-country-iso">—</span>
          </button>
          {filtered.map(c => (
            <button
              key={c.code}
              type="button"
              className={'world-country-opt' + (currentCode === c.code ? ' is-selected' : '')}
              onClick={() => choose(c.code)}
            >
              <span>
                {c.flag} {c.nameVi} <small>({c.nameEn})</small>
              </span>
              <span className="world-country-iso">{c.code}</span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ArtistCountryBadge({ artist }: { artist: string }) {
  const code = useArtistCountryCode(artist);
  const [open, setOpen] = useState(false);
  const meta = code ? WORLD_COUNTRY_BY_CODE[code] : null;

  return (
    <>
      <button
        type="button"
        className={'artist-country-pill' + (meta ? ' is-set' : '')}
        aria-label={`Quốc gia của ${artist}: ${meta ? meta.nameVi : 'Chưa xác định'}`}
        onClick={e => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <span>{meta ? `${meta.flag} ${meta.nameVi}` : '+ Quốc gia'}</span>
      </button>
      {open && (
        <ArtistCountryPickerModal
          artist={artist}
          currentCode={code}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
