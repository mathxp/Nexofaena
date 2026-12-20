// "12.345.678-k", "12345678-K" y "12345678k" son el mismo RUT.
export const normalizarRut = (rut) => String(rut ?? '').replace(/[^0-9kK]/g, '').toUpperCase();

// Para mostrar: respeta un RUT enmascarado ("*****02-K").
export const rutVisible = (rut) => (String(rut).includes('*') ? rut : formatearRut(rut));

// "123456785" -> "12.345.678-5"
export const formatearRut = (rut) => {
  const limpio = normalizarRut(rut);
  if (limpio.length < 2) return limpio;
  return `${limpio.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${limpio.slice(-1)}`;
};
