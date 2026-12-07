export default function Brand({ title, subtitle, showText = true }) {
  return (
    <div className="pcu-brand">
      <span className="pcu-brand__mark">
        <img
          src="/pcu-logo.png"
          alt={showText ? '' : `${title} logo`}
          className="pcu-brand__logo"
        />
      </span>
      {showText && (
        <div className="pcu-brand__text">
          <p className="pcu-brand__title">{title}</p>
          <p className="pcu-brand__subtitle">{subtitle}</p>
        </div>
      )}
    </div>
  )
}
