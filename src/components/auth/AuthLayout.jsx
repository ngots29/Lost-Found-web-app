import Brand from '../Brand.jsx'

const LEFT = {
  student: { head: 'Reuniting students with what they lose.', text: 'Report a missing item, log what you found, and follow updates from the LFO.' },
  admin: { head: 'Administrator Portal', text: 'Approve student access requests, review posts, and manage LFO handovers.' }
}
export default function AuthLayout({ variant = 'student', eyebrow, title, subtitle, foot, children }) {
  
  const L = LEFT[variant]
  const brand = <Brand title="Philippine Christian University" subtitle="Lost &amp; Found System" />
  
  return (<div className="style-AuthLayout-3"><div className="style-AuthLayout-4">
    
    <aside className="style-AuthLayout-5">{brand}
      {L && <>
        <div><h2 className="style-AuthLayout-6">{L.head}</h2><p className="style-AuthLayout-7">{L.text}</p></div>
        {L.foot && <p className="style-AuthLayout-8">{L.foot}</p>}
      </>}</aside>
    <main className="style-AuthLayout-9"><div className="style-AuthLayout-10"><Brand title="Philippine Christian University" subtitle="Lost &amp; Found System" /></div>
      {eyebrow && <p className="style-AuthLayout-13">{eyebrow}</p>}

      <h1 className="style-AuthLayout-14">{title}</h1>

      {subtitle && <p className="style-AuthLayout-15">{subtitle}</p>}{children}

      {foot && <div className="style-AuthLayout-16">{foot}</div>}</main></div>

  </div>)
}
