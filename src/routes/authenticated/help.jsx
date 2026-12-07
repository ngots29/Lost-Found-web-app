const Q = [
  ['How do I report a lost item?', 'Open Report Lost, describe the item, and submit it. Your post is visible to students right away. We will notify you if an LFO-held item exactly matches its category, title, color, and description.'],
  ['How do I report an item I found?', 'Attach at least one photo and submit the report for administrator review. If approved, tell the LFO when you can bring it in. The item is listed only after staff confirm they received it.'],
  ['Why was my found-item report rejected?', 'The reason appears on My Posts and in your notifications. Rejection also restricts found-item reports for 24 hours; access is restored automatically when the restriction expires.'],
  ['Who can see my photos?', 'Only you and administrators can see a found-item photo before the LFO receives the item. After receipt, the listing and photos become available to students.'],
  ['My details are wrong.', 'Your registration details were verified by an administrator and cannot be edited. Ask the administrator to correct them.']
]
export default function Help() {
  return (<div className="style-help-1"><h1 className="style-help-2">Help & support</h1><div className="style-help-3">{Q.map(([q, a]) => <details key={q} className="card style-help-4"><summary className="style-help-5">{q}</summary><p className="style-help-6">{a}</p></details>)}</div></div>)
}
