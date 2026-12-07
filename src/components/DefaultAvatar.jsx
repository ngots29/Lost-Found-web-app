export default function DefaultAvatar({ className, title }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true" title={title}>
      <circle cx="32" cy="32" r="32" fill="#b4b6b8" />
      <circle cx="32" cy="24" r="11" fill="#292d32" />
      <path d="M8 64c2-13 11-22 24-22s22 9 24 22H8Z" fill="#292d32" />
    </svg>
  )
}
