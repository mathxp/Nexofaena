// "12.345.678-k", "12345678-K" y "12345678k" son el mismo RUT.
export const normalizarRut = (rut) => String(rut ?? '').replace(/[^0-9kK]/g, '').toUpperCase();
