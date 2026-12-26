// INN is an identifier, never a number. Keep leading zeroes in every request.
const company = [2, 4, 10, 3, 5, 9, 4, 6, 8]
const individual = [7, ...company]
const digit = (inn, weights) =>
  weights.reduce((sum, weight, i) => sum + weight * Number(inn[i]), 0) % 11 % 10

export function normalizeInn(value) {
  return typeof value === 'string' ? value.replace(/[\s-]/g, '') : ''
}

export function innError(inn) {
  if (!/^(?:\d{10}|\d{12})$/.test(inn)) return 'Введите 10 цифр ИНН организации или 12 цифр ИНН предпринимателя.'
  const valid = inn.length === 10
    ? digit(inn, company) === Number(inn[9])
    : digit(inn, individual) === Number(inn[10]) && digit(inn, [3, ...individual]) === Number(inn[11])
  return valid && !/^0+$/.test(inn) ? '' : 'Проверьте ИНН. Контрольные цифры не совпадают.'
}
