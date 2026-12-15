import { useId } from 'react'

function buildSmoothPath(coords) {
  if (coords.length < 2) return ''
  if (coords.length === 2) {
    return `M${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)} L${coords[1][0].toFixed(1)} ${coords[1][1].toFixed(1)}`
  }
  // Catmull-Rom to cubic Bezier conversion for a natural, flowing wave through real data points
  let d = `M${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[Math.max(0, i - 1)]
    const p1 = coords[i]
    const p2 = coords[i + 1]
    const p3 = coords[Math.min(coords.length - 1, i + 2)]

    const cp1x = p1[0] + (p2[0] - p0[0]) / 6
    const cp1y = p1[1] + (p2[1] - p0[1]) / 6
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6
    const cp2y = p2[1] - (p3[1] - p1[1]) / 6

    d += ` C${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`
  }
  return d
}

// Tiny trend line for a KPI card. Purely decorative: it plots the values it
// is given, never invents any, and is hidden from assistive tech because the
// real figure and its comparison are already in the card text.
function Sparkline({ values = [], width = 220, height = 28 }) {
  const gradientId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const points = (values || [])
    .filter((v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)))
    .map(Number)

  if (points.length < 2) return null

  const padX = 4
  const padY = 4
  const innerW = width - padX * 2
  const innerH = height - padY * 2

  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min

  const stepX = innerW / (points.length - 1)
  const coords = points.map((value, index) => [
    padX + index * stepX,
    span === 0
      ? padY + innerH * 0.55
      : Math.max(padY, Math.min(padY + innerH, padY + innerH - ((value - min) / span) * innerH)),
  ])

  const line = buildSmoothPath(coords)
  const firstX = coords[0][0]
  const [lastX, lastY] = coords[coords.length - 1]
  const area = `${line} L${lastX.toFixed(1)} ${height} L${firstX.toFixed(1)} ${height} Z`

  return (
    <svg
      className="db-spark"
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height="100%"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={lastX} cy={lastY} r="2.2" fill="currentColor" />
    </svg>
  )
}

export default Sparkline
