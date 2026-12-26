// Use the APP number assigned to 围炉. A website ICP number does not identify an app.
export const appRegistration: string = ''
export const registrySite: string = 'https://beian.miit.gov.cn/'

export function validRegistration(value: string): boolean {
  return /^[\u4e00-\u9fa5]ICP(?:备|证)[0-9]+号-[0-9]+A$/.test(value)
}
