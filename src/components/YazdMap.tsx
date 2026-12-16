import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { ChevronLeft, MapPin, Navigation } from 'lucide-react';
import type { PublicProperty } from '../types';
import {
  formatNumberFa,
  formatPropertyPrimaryPrice,
  getPrimaryArea,
  toPersianDigits,
} from '../utils/propertyLogic';

interface YazdMapProps {
  properties?: PublicProperty[];
  selectedId?: string | null;
  onSelectProperty?: (property: PublicProperty) => void;
  onOpenProperty?: (property: PublicProperty) => void;
  singlePin?: { lat: number; lng: number; label: string };
  pickLocation?: {
    lat: number;
    lng: number;
    onChange: (lat: number, lng: number) => void;
  };
  heightClass?: string;
}

function createGoldPinIcon(active: boolean) {
  const fill = active ? '#48494E' : '#C5A363';
  const stroke = active ? '#ECB122' : '#FAF7F1';
  const size = active ? 38 : 30;
  return L.divIcon({
    className: 'bamyazd-map-pin',
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    html: `<svg width="${size}" height="${size}" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M18 3C11.37 3 6 8.37 6 15C6 23.25 18 33 18 33C18 33 30 23.25 30 15C30 8.37 24.63 3 18 3Z" fill="${fill}" stroke="${stroke}" stroke-width="2.2"/>
      <circle cx="18" cy="14.5" r="4.2" fill="#FAF7F1"/>
    </svg>`,
  });
}

export function YazdMap({
  properties = [],
  selectedId,
  onSelectProperty,
  onOpenProperty,
  singlePin,
  pickLocation,
  heightClass = 'h-[480px]',
}: YazdMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const [tileOffline, setTileOffline] = useState(false);

  const selectedProperty = properties.find((p) => p.id === selectedId) || null;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = singlePin
      ? [singlePin.lat, singlePin.lng]
      : pickLocation
      ? [pickLocation.lat, pickLocation.lng]
      : [31.868, 54.365];

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: singlePin ? 14 : 12,
      zoomControl: false,
      attributionControl: true,
    });

    L.control.zoom({ position: 'topleft' }).addTo(map);

    let failedTiles = 0;
    const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 18,
    });
    tileLayer.on('tileerror', () => {
      failedTiles += 1;
      if (failedTiles >= 4) setTileOffline(true);
    });
    tileLayer.addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layerGroup;

    if (pickLocation) {
      map.on('click', (e: L.LeafletMouseEvent) => {
        pickLocation.onChange(
          Number(e.latlng.lat.toFixed(5)),
          Number(e.latlng.lng.toFixed(5))
        );
      });
    }

    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
    // Mount map once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update markers
  useEffect(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();

    if (pickLocation) {
      L.marker([pickLocation.lat, pickLocation.lng], {
        icon: createGoldPinIcon(true),
      }).addTo(layer);
      map.panTo([pickLocation.lat, pickLocation.lng], { animate: true });
      return;
    }

    if (singlePin) {
      // Approximate circle + gold marker (respecting privacy when exact address is hidden)
      L.circle([singlePin.lat, singlePin.lng], {
        radius: 320,
        color: '#C5A363',
        fillColor: '#E7D09B',
        fillOpacity: 0.28,
        weight: 1.5,
      }).addTo(layer);
      L.marker([singlePin.lat, singlePin.lng], {
        icon: createGoldPinIcon(true),
      })
        .bindTooltip(singlePin.label, { direction: 'top', offset: [0, -34] })
        .addTo(layer);
      map.setView([singlePin.lat, singlePin.lng], 14);
      return;
    }

    properties.forEach((prop) => {
      const isSelected = prop.id === selectedId;
      const marker = L.marker([prop.lat, prop.lng], {
        icon: createGoldPinIcon(isSelected),
        zIndexOffset: isSelected ? 600 : 100,
      });
      marker.on('click', () => {
        onSelectProperty?.(prop);
      });
      marker.addTo(layer);
    });

    if (selectedProperty) {
      map.panTo([selectedProperty.lat, selectedProperty.lng], { animate: true });
    }
  }, [properties, selectedId, singlePin, pickLocation, onSelectProperty, selectedProperty]);

  return (
    <div
      className={`relative w-full ${heightClass} rounded-2xl overflow-hidden border border-[#DDD3C7] bg-[#E8DED2]`}
      data-testid="yazd-map"
    >
      <div ref={containerRef} className="w-full h-full" />

      {tileOffline && (
        <div className="absolute top-3 right-3 z-20 max-w-xs bg-[#FAF7F1]/95 border border-[#DDD3C7] rounded-xl px-3.5 py-2.5 text-xs text-[#48494E] shadow-sm">
          <div className="font-semibold text-[#29292B] flex items-center gap-1.5">
            <Navigation className="w-3.5 h-3.5 text-[#C5A363]" />
            نمایش محدود نقشه
          </div>
          <p className="mt-1 text-[#666461] leading-5">
            بارگذاری لایه نقشه OpenStreetMap در این شبکه با محدودیت مواجه شد؛ موقعیت نشانگرها و فهرست املاک همچنان فعال است.
          </p>
        </div>
      )}

      {pickLocation && (
        <div className="absolute bottom-3 right-3 z-20 bg-[#FAF7F1]/95 border border-[#DDD3C7] rounded-xl px-3 py-2 text-xs text-[#48494E] shadow-sm">
          برای تعیین موقعیت تقریبی روی نقشه یزد کلیک کنید ·{' '}
          <span className="tabular-nums" dir="ltr">
            {pickLocation.lat.toFixed(4)}, {pickLocation.lng.toFixed(4)}
          </span>
        </div>
      )}

      {selectedProperty && !singlePin && !pickLocation && (
        <div className="absolute bottom-3 inset-x-3 z-20 bg-[#FAF7F1]/97 backdrop-blur-sm border border-[#DDD3C7] rounded-2xl p-3 shadow-lg flex items-center gap-3">
          {selectedProperty.images[0] && (
            <img
              src={selectedProperty.images[0].url}
              alt={selectedProperty.title}
              referrerPolicy="no-referrer"
              className="w-20 h-16 rounded-xl object-cover shrink-0 bg-[#E8DED2]"
            />
          )}
          <div className="flex-1 min-w-0">
            <h4 className="text-sm font-bold text-[#29292B] truncate">{selectedProperty.title}</h4>
            <div className="text-xs text-[#666461] flex items-center gap-2 mt-0.5 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3 h-3 text-[#C5A363]" />
                {selectedProperty.neighborhood}
              </span>
              {getPrimaryArea(selectedProperty) && (
                <span>· {formatNumberFa(getPrimaryArea(selectedProperty))} متر</span>
              )}
              {selectedProperty.bedrooms ? (
                <span>· {toPersianDigits(selectedProperty.bedrooms)} خواب</span>
              ) : null}
            </div>
            <div className="text-xs font-bold text-[#9A7A3A] mt-1 tabular-nums">
              {formatPropertyPrimaryPrice(selectedProperty)}
            </div>
          </div>
          {onOpenProperty && (
            <button
              type="button"
              onClick={() => onOpenProperty(selectedProperty)}
              className="shrink-0 h-10 px-3 rounded-xl gold-surface text-xs font-semibold inline-flex items-center gap-1"
            >
              <span>مشاهده</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
