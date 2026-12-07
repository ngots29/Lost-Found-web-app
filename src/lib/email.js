export const isPcuEmail = value => /^[^\s@]+@pcu\.edu\.ph$/i.test(String(value ?? '').trim())
