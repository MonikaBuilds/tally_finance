import { useId } from 'react'

// Tiny trend line for a KPI card. Purely decorative: it plots the values it
// is given, never invents any, and is hidden from assistive tech because the
// real figure and its comparison are already in the card text.
function Sparkline({ values = [], width = 104, height = 32 }) {
  const gradientId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const points = (values || []).map(Number).filter(Number.isFinite)

  if (points.length < 2) return null

  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min || 1

  const stepX = width / (points.length - 1)
  const coords = points.map((value, index) => [
    index * stepX,
    height - 3 - ((value - min) / span) * (height - 6),
  ])

  const line = coords
    .map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(' ')
  const area = `${line} L${width} ${height} L0 ${height} Z`
  const [lastX, lastY] = coords[coords.length - 1]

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
