const personNamePattern = /^\p{L}+(?:\s+\p{L}+|[-'’]\p{L}+)*$/u
const lettersAndSpacesPattern = /^\p{L}+(?:\s+\p{L}+)*$/u

export const isPersonName = value => personNamePattern.test(String(value ?? '').trim())
export const isLettersAndSpaces = value => lettersAndSpacesPattern.test(String(value ?? '').trim())
