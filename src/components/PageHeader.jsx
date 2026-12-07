export default function PageHeader({ eyebrow, title, subtitle, children }) {
  return (<div className="style-PageHeader-1"><div>
    {eyebrow && <p className="style-PageHeader-2">{eyebrow}</p>}
    <h1 className="style-PageHeader-3">{title}</h1>{subtitle && <p className="style-PageHeader-4">{subtitle}</p>}</div>
    {children && <div className="style-PageHeader-5">{children}</div>}</div>)
}
