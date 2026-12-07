import { useState } from 'react'
import { Eye, EyeOff, Lock } from 'lucide-react'
const Box = ({ id, label, right, icon: Icon, end, ...p }) => (
  <div className="style-parts-1"><div className="style-parts-2"><label htmlFor={id} className="style-parts-3">{label}</label>{right}</div>
    <div className="style-parts-4">
      {Icon && <Icon size={20} className="style-parts-5" />}<input id={id} className="style-parts-6" {...p} />{end}</div></div>)
export const IconField = props => <Box {...props} />
export function PasswordField(props) {
  const [show, setShow] = useState(false)
  return <Box icon={Lock} {...props} type={show ? 'text' : 'password'} end={<button type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)} className="style-parts-7">{show ? <EyeOff size={20} /> : <Eye size={20} />}</button>} />
}
export const Alert = ({ err, msg }) => err ? <p role="alert" className="style-parts-8">{err}</p> : msg ? <p role="status" className="style-parts-9">{msg}</p> : null
