import type { DataSourceMode, FairfaxParcelContext } from '../src/contract';
import { CityHallApiError } from './errors';
import { getGeminiClient } from './factory';

const MAR_QUERY_URL =
  'https://www.fairfaxcounty.gov/euclid/rest/services/GIS/MasterAddressRepository/FeatureServer/0/query';
const ZONING_QUERY_URL =
  'https://www.fairfaxcounty.gov/euclid/rest/services/GIS/Zoning/MapServer/0/query';
const METRO_QUERY_URL =
  'https://www.fairfaxcounty.gov/euclid/rest/services/FCDOT/Transportation/MapServer/1/query';
const CENSUS_GEOCODER_URL =
  'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

const GIS_TIMEOUT_MS = 8000;
const GEMINI_EXTRACT_MODEL = 'gemini-3.5-flash-lite';
const EARTH_RADIUS_FT = 20_902_231;

interface ExtractedPromptData {
  address: string | null;
  sqFt: number | null;
  powerMw: number | null;
}

interface GeocodedPoint {
  address: string;
  lat: number;
  lng: number;
  parcelPin?: string;
}

const EXTRACT_SCHEMA = {
  type: 'object',
  required: ['address', 'sqFt', 'powerMw'],
  properties: {
    address: { type: ['string', 'null'] },
    sqFt: { type: ['number', 'null'] },
    powerMw: { type: ['number', 'null'] },
  },
} as const;

async function fetchJson<T>(
  url: string,
  stage: 'arcgis_geocode' | 'arcgis_zoning' | 'arcgis_metro',
  headers?: Record<string, string>,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      signal: AbortSignal.timeout(GIS_TIMEOUT_MS),
      headers,
    });
  } catch (err) {
    throw new CityHallApiError(
      502,
      stage,
      `Live request failed at stage ${stage}.`,
      err instanceof Error ? err.message : String(err),
    );
  }

  if (!res.ok) {
    throw new CityHallApiError(
      502,
      stage,
      `Live upstream service returned HTTP ${res.status}.`,
      `URL: ${url}`,
    );
  }

  const data = (await res.json()) as T & { error?: { code?: number; message?: string } };
  if (data && typeof data === 'object' && 'error' in data && data.error) {
    throw new CityHallApiError(
      502,
      stage,
      `ArcGIS returned an error: ${data.error.message ?? 'Unknown ArcGIS error'}`,
      `Code: ${data.error.code ?? 'unknown'}`,
    );
  }
  return data;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function haversineFt(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_FT * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Local tangent-plane point-to-segment distance in feet (accurate over county distances).
 */
function pointToSegmentFt(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const latScale = 364_000;
  const lngScale = 364_000 * Math.cos(toRadians(py));

  const x0 = 0;
  const y0 = 0;
  const x1 = (ax - px) * lngScale;
  const y1 = (ay - py) * latScale;
  const x2 = (bx - px) * lngScale;
  const y2 = (by - py) * latScale;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(x1 - x0, y1 - y0);
  }
  const t = Math.max(0, Math.min(1, ((x0 - x1) * dx + (y0 - y1) * dy) / lenSq));
  return Math.hypot(x1 + t * dx - x0, y1 + t * dy - y0);
}

function pointToRingsDistanceFt(lng: number, lat: number, rings: number[][][]): number {
  let minFt = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[i + 1];
      const d = pointToSegmentFt(lng, lat, ax, ay, bx, by);
      if (d < minFt) minFt = d;
    }
  }
  return minFt;
}

async function extractPromptInputs(query: string): Promise<{
  address: string;
  sqFt: number;
  powerMw: number;
}> {
  const ai = getGeminiClient('nl_extract');
  let response;
  try {
    response = await ai.models.generateContent({
      model: GEMINI_EXTRACT_MODEL,
      contents: `Extract the Fairfax County street address, proposed building square footage (sqFt as a number), and IT power load in megawatts (powerMw as a number) from this user query. Return null for any field not present.\n\nQuery: "${query}"`,
      config: {
        responseMimeType: 'application/json',
        responseJsonSchema: EXTRACT_SCHEMA,
        temperature: 0,
      },
    });
  } catch (err) {
    throw new CityHallApiError(
      502,
      'nl_extract',
      'Live Gemini NL extraction request failed.',
      err instanceof Error ? err.message : String(err),
    );
  }

  let parsed: ExtractedPromptData;
  try {
    parsed = JSON.parse(response.text ?? '') as ExtractedPromptData;
  } catch (err) {
    throw new CityHallApiError(
      502,
      'nl_extract',
      'Gemini returned invalid JSON during NL extraction.',
      err instanceof Error ? err.message : String(err),
    );
  }

  const missing: string[] = [];
  if (!parsed.address || !parsed.address.trim()) missing.push('street address');
  if (typeof parsed.sqFt !== 'number' || !Number.isFinite(parsed.sqFt) || parsed.sqFt <= 0) {
    missing.push('building size (sq ft)');
  }
  if (typeof parsed.powerMw !== 'number' || !Number.isFinite(parsed.powerMw) || parsed.powerMw <= 0) {
    missing.push('IT power load (MW)');
  }

  if (missing.length > 0) {
    throw new CityHallApiError(
      400,
      'validation',
      `Could not extract ${missing.join(', ')} from query.`,
      'Include a Fairfax County street address, building size in sq ft, and power load in MW.',
    );
  }

  return {
    address: parsed.address!.trim(),
    sqFt: parsed.sqFt!,
    powerMw: parsed.powerMw!,
  };
}

function escapeSql(value: string): string {
  return value.replace(/'/g, "''").trim();
}

function parseStreetParts(address: string): { streetNum?: string; streetName?: string } {
  const streetSegment = address.split(',')[0]?.trim() ?? address;
  const match = streetSegment.match(/^(\d+[A-Za-z]?)\s+(.+)$/);
  if (!match) return {};

  const streetNum = match[1].replace(/[A-Za-z]+$/, '');
  const rawName = match[2]
    .replace(/\b(RD|ROAD|DR|DRIVE|ST|STREET|AVE|AVENUE|BLVD|BOULEVARD|PKWY|PARKWAY|LN|LANE|CT|COURT|CIR|CIRCLE|WAY|PL|PLACE|TER|TERRACE)\.?$/i, '')
    .trim()
    .toUpperCase();

  return { streetNum, streetName: rawName };
}

interface MarResponse {
  features?: Array<{
    attributes: {
      ADDRESS_1?: string;
      CITY?: string;
      ZIP?: string;
      PARCEL_PIN?: string;
    };
    geometry?: { x: number; y: number };
  }>;
}

async function geocodeViaFairfaxMar(address: string): Promise<GeocodedPoint | null> {
  const { streetNum, streetName } = parseStreetParts(address);
  const whereClause =
    streetNum && streetName
      ? `STREET_NUM='${escapeSql(streetNum)}' AND STREET_NAME LIKE '${escapeSql(streetName)}%'`
      : `ADDRESS_1 LIKE '${escapeSql(address.split(',')[0].toUpperCase())}%'`;

  const params = new URLSearchParams({
    where: whereClause,
    outFields: 'ADDRESS_1,CITY,ZIP,PARCEL_PIN',
    resultRecordCount: '5',
    outSR: '4326',
    f: 'json',
  });

  const data = await fetchJson<MarResponse>(`${MAR_QUERY_URL}?${params.toString()}`, 'arcgis_geocode');
  const first = data.features?.find((f) => f.geometry && Number.isFinite(f.geometry.x));
  if (!first?.geometry) return null;

  const { ADDRESS_1, CITY, ZIP, PARCEL_PIN } = first.attributes;
  const formatted = [ADDRESS_1, CITY, 'VA', ZIP].filter(Boolean).join(', ');
  return {
    address: formatted || address,
    lat: first.geometry.y,
    lng: first.geometry.x,
    parcelPin: PARCEL_PIN,
  };
}

async function geocodeViaCensusOrNominatim(address: string): Promise<GeocodedPoint | null> {
  const qualified = /fairfax|va|virginia/i.test(address) ? address : `${address}, Fairfax County, VA`;
  const censusParams = new URLSearchParams({
    address: qualified,
    benchmark: 'Public_AR_Current',
    format: 'json',
  });

  try {
    const censusRes = await fetch(`${CENSUS_GEOCODER_URL}?${censusParams.toString()}`, {
      signal: AbortSignal.timeout(GIS_TIMEOUT_MS),
    });
    if (censusRes.ok) {
      const data = (await censusRes.json()) as {
        result?: {
          addressMatches?: Array<{
            matchedAddress?: string;
            coordinates?: { x: number; y: number };
          }>;
        };
      };
      const match = data.result?.addressMatches?.[0];
      if (match?.coordinates) {
        return {
          address: match.matchedAddress ?? address,
          lat: match.coordinates.y,
          lng: match.coordinates.x,
        };
      }
    }
  } catch {
    // Fall through to Nominatim live geocoder
  }

  const nomParams = new URLSearchParams({
    q: qualified,
    format: 'json',
    limit: '1',
  });
  const nomRes = await fetch(`${NOMINATIM_SEARCH_URL}?${nomParams.toString()}`, {
    signal: AbortSignal.timeout(GIS_TIMEOUT_MS),
    headers: { 'User-Agent': 'CityHall-Fairfax-Radar/1.0' },
  });
  if (!nomRes.ok) return null;

  const nomData = (await nomRes.json()) as Array<{
    display_name?: string;
    lat?: string;
    lon?: string;
  }>;
  const first = nomData[0];
  if (!first?.lat || !first?.lon) return null;

  const lat = Number(first.lat);
  const lng = Number(first.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return { address, lat, lng };
}

export async function geocodeFairfaxAddress(address: string): Promise<GeocodedPoint> {
  const marHit = await geocodeViaFairfaxMar(address);
  if (marHit) return marHit;

  const publicHit = await geocodeViaCensusOrNominatim(address);
  if (publicHit) return publicHit;

  throw new CityHallApiError(
    404,
    'arcgis_geocode',
    `Address "${address}" was not found in Fairfax County Master Address Repository or public geocoders.`,
  );
}

interface ZoningQueryResponse {
  features?: Array<{
    attributes: {
      ZONECODE?: string;
      ZONETYPE?: string;
    };
    geometry?: {
      rings?: number[][][];
    };
  }>;
}

const ZONE_NAME_MAP: Record<string, string> = {
  INDUSTRIAL: 'Industrial',
  COMMERCIAL: 'Commercial',
  TYSON: 'Planned Tysons Corner',
  RESIDENTIAL: 'Residential',
  PLANNED: 'Planned Development',
};

function formatZoneName(zoneCode: string, zoneType?: string): string {
  const typeLabel = zoneType ? (ZONE_NAME_MAP[zoneType.toUpperCase()] ?? zoneType) : 'Fairfax Zoning';
  return `${zoneCode} (${typeLabel})`;
}

export async function queryFairfaxZoningAndResidentialDistance(
  lat: number,
  lng: number,
): Promise<{ zone: string; zoneName: string; distResidentialFt: number }> {
  const parcelParams = new URLSearchParams({
    geometry: `${lng},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'ZONECODE,ZONETYPE',
    returnGeometry: 'false',
    f: 'json',
  });

  const parcelZoning = await fetchJson<ZoningQueryResponse>(
    `${ZONING_QUERY_URL}?${parcelParams.toString()}`,
    'arcgis_zoning',
  );

  const zoneAttr = parcelZoning.features?.[0]?.attributes;
  if (!zoneAttr?.ZONECODE) {
    throw new CityHallApiError(
      404,
      'arcgis_zoning',
      'Coordinates did not intersect any Fairfax County zoning district.',
      `lat=${lat}, lng=${lng}`,
    );
  }

  const zone = zoneAttr.ZONECODE.trim();
  const zoneName = formatZoneName(zone, zoneAttr.ZONETYPE);

  if (/^(R-|PDH|PRC)/i.test(zone)) {
    return { zone, zoneName, distResidentialFt: 0 };
  }

  for (const radiusFt of ['5280', '15840']) {
    const resParams = new URLSearchParams({
      geometry: `${lng},${lat}`,
      geometryType: 'esriGeometryPoint',
      inSR: '4326',
      distance: radiusFt,
      units: 'esriSRUnit_Foot',
      spatialRel: 'esriSpatialRelIntersects',
      where: "ZONECODE LIKE 'R-%' OR ZONECODE LIKE 'PDH%' OR ZONECODE LIKE 'PRC%'",
      outFields: 'ZONECODE',
      outSR: '4326',
      f: 'json',
    });

    const resData = await fetchJson<ZoningQueryResponse>(
      `${ZONING_QUERY_URL}?${resParams.toString()}`,
      'arcgis_zoning',
    );

    const features = resData.features ?? [];
    if (features.length > 0) {
      let minFt = Infinity;
      for (const feat of features) {
        const rings = feat.geometry?.rings;
        if (!rings) continue;
        const d = pointToRingsDistanceFt(lng, lat, rings);
        if (d < minFt) minFt = d;
      }
      if (Number.isFinite(minFt)) {
        return { zone, zoneName, distResidentialFt: Math.round(minFt) };
      }
    }
  }

  return { zone, zoneName, distResidentialFt: 15840 };
}

interface MetroResponse {
  features?: Array<{
    attributes: { NAME?: string };
    geometry?: { x: number; y: number };
  }>;
}

export async function queryNearestMetro(
  lat: number,
  lng: number,
): Promise<{ distMetroFt: number; nearestMetroName: string }> {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: 'NAME',
    outSR: '4326',
    f: 'json',
  });

  const data = await fetchJson<MetroResponse>(
    `${METRO_QUERY_URL}?${params.toString()}`,
    'arcgis_metro',
  );

  const stations = data.features ?? [];
  if (stations.length === 0) {
    throw new CityHallApiError(
      502,
      'arcgis_metro',
      'Fairfax FCDOT Metrorail Stations layer returned 0 stations.',
    );
  }

  let bestName = 'Unknown Station';
  let minFt = Infinity;
  for (const station of stations) {
    if (!station.geometry) continue;
    const d = haversineFt(lat, lng, station.geometry.y, station.geometry.x);
    if (d < minFt) {
      minFt = d;
      bestName = station.attributes.NAME?.trim() || 'Metrorail Station';
    }
  }

  if (!Number.isFinite(minFt)) {
    throw new CityHallApiError(
      502,
      'arcgis_metro',
      'No Metrorail station geometries returned by Fairfax FCDOT.',
    );
  }

  return {
    distMetroFt: Math.round(minFt),
    nearestMetroName: bestName,
  };
}

/**
 * Resolves a natural language Fairfax County data center query into a full
 * FairfaxParcelContext using live Gemini NL extraction + live Fairfax GIS APIs.
 */
export async function resolveFairfaxParcel(query: string): Promise<{
  project: FairfaxParcelContext;
  source: DataSourceMode;
}> {
  const extracted = await extractPromptInputs(query);
  const geocoded = await geocodeFairfaxAddress(extracted.address);

  const [zoningInfo, metroInfo] = await Promise.all([
    queryFairfaxZoningAndResidentialDistance(geocoded.lat, geocoded.lng),
    queryNearestMetro(geocoded.lat, geocoded.lng),
  ]);

  return {
    source: 'live_arcgis',
    project: {
      address: geocoded.address,
      sqFt: extracted.sqFt,
      powerMw: extracted.powerMw,
      zone: zoningInfo.zone,
      zoneName: zoningInfo.zoneName,
      distResidentialFt: zoningInfo.distResidentialFt,
      distMetroFt: metroInfo.distMetroFt,
      nearestMetroName: metroInfo.nearestMetroName,
      lat: geocoded.lat,
      lng: geocoded.lng,
      ...(geocoded.parcelPin ? { parcelPin: geocoded.parcelPin } : {}),
    },
  };
}
