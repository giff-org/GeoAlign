import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Browser, coords, t, type Point } from '@/lib/guard';
import { Input } from './ui/input';
import { Button } from './ui/button';

type Props = { point: Point; pick?: (point: Point) => void; radius?: number; accuracy?: number };
export function MapView({ point, pick, radius, accuracy }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const onPick = useRef(pick);
  onPick.current = pick;
  useEffect(() => {
    const m = (map.current = L.map(container.current!, { scrollWheelZoom: false }));
    const tiles = Browser.gui.mapTiles();
    L.tileLayer(tiles.url, { ...tiles.info, maxZoom: 19 }).addTo(m);
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(container.current!);
    return () => {
      resize.disconnect();
      m.remove();
    };
  }, []);
  useEffect(() => {
    const m = map.current!;
    const center: L.LatLngTuple = [point.latitude, point.longitude];
    const layers = L.layerGroup().addTo(m);
    function select(p: L.LatLng) {
      onPick.current?.({ latitude: Math.max(-90, Math.min(90, p.lat)), longitude: p.wrap().lng });
    }
    const click = (e: L.LeafletMouseEvent) => select(e.latlng);
    m.on('click', click);
    // Draw both radii around an illustrative point without requesting the user's location.
    if (radius && accuracy) {
      L.circle(center, { radius: accuracy, color: '#2563eb', weight: 2, fillOpacity: 0.1 }).addTo(layers);
      L.circle(center, { radius, color: '#dc2626', weight: 2, fillOpacity: 0.18 }).addTo(layers);
      m.fitBounds(L.latLng(center).toBounds(accuracy * 2), { padding: [16, 16], animate: false });
    } else m.setView(center, m.getZoom() || 12, { animate: false });
    const marker = L.marker(center, {
      draggable: !!onPick.current,
      icon: L.divIcon({ className: 'location-pin', html: '<span></span>', iconSize: [24, 24], iconAnchor: [12, 28] }),
    }).addTo(layers);
    marker.on('dragend', () => select(marker.getLatLng()));
    return () => {
      m.off('click', click);
      layers.remove();
    };
  }, [point.latitude, point.longitude, radius, accuracy]);
  return <div className="min-h-64 h-full rounded-lg" ref={container} />;
}

export function SearchPlace({ pick }: { pick: (point: Point) => void }) {
  const [busy, set] = useState(false);
  const [message, show] = useState('');
  async function find(q: string) {
    show('');
    // Coordinate input stays local. Only explicit address searches go to the geocoder.
    if (/^[-+.\d\s,，]+$/.test(q)) {
      const values = q.split(/\s*[,，]\s*|\s+/);
      const [latitude, longitude] = values.map(Number);
      if (values.length !== 2 || values.includes('') || !(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180))
        return show(t('errorCoordinates'));
      pick({ latitude, longitude });
      return;
    }
    set(true);
    try {
      const url = new URL('https://photon.komoot.io/api/');
      url.search = new URLSearchParams({ q, limit: '1' }).toString();
      const res = await fetch(url, { signal: AbortSignal.timeout(10000), credentials: 'omit' });
      if (!res.ok) throw Error();
      const feature = (await res.json()).features[0];
      if (!feature) return show(t('noResults'));
      const [longitude, latitude] = feature.geometry.coordinates;
      if (
        !Number.isFinite(longitude) ||
        !Number.isFinite(latitude) ||
        Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180
      )
        throw Error();
      pick({ latitude, longitude });
      show(
        [feature.properties.name, feature.properties.country].filter(Boolean).join(', ') ||
          coords({ latitude, longitude }),
      );
    } catch {
      show(t('queryFailed'));
    } finally {
      set(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void find(String(new FormData(e.currentTarget).get('query')).trim());
      }}
    >
      <div className="flex gap-2">
        <Input
          name="query"
          required
          pattern=".*\S.*"
          aria-label={t('searchPlaceOrCoord')}
          placeholder={t('searchPlaceOrCoord')}
        />
        <Button disabled={busy} size="icon" className="shrink-0" aria-label={t('search')}>
          <Search />
        </Button>
      </div>
      {message && <small role="status">{message}</small>}
    </form>
  );
}
