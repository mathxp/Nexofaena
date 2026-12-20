"""Firmas ficticias para los datos de demostración.

Solo las usa el seed: son garabatos generados, no la firma de nadie. Las
entregas que las llevan quedan marcadas con OBSERVACION_DEMO y su comprobante
lo dice, para que nunca pasen por un registro real.
"""
import base64
import math
import random
import struct
import zlib

OBSERVACION_DEMO = "Datos de demostración"
ANCHO, ALTO = 360, 130


def _png(filas):
    def bloque(tipo, datos):
        return struct.pack(">I", len(datos)) + tipo + datos + struct.pack(">I", zlib.crc32(tipo + datos))

    crudo = b"".join(b"\x00" + bytes(
        sum(bit << (7 - i) for i, bit in enumerate(fila[x:x + 8])) for x in range(0, ANCHO, 8)
    ) for fila in filas)
    return (
        b"\x89PNG\r\n\x1a\n"
        + bloque(b"IHDR", struct.pack(">IIBBBBB", ANCHO, ALTO, 1, 0, 0, 0, 0))
        + bloque(b"IDAT", zlib.compress(crudo, 9)) + bloque(b"IEND", b"")
    )


def firma_ficticia(persona, entrega):
    """Garabato como data URI. Cada persona tiene su trazo, y cada entrega una
    variación pequeña, como pasa al firmar de verdad."""
    trazo, pulso = random.Random(f"firma-{persona}"), random.Random(f"{persona}-{entrega}")
    ondas = [(trazo.uniform(14, 34), trazo.uniform(0.5, 1.6) * n, trazo.uniform(0, 6.28)) for n in (5, 9, 14)]
    vuelo, largo = trazo.uniform(6, 20), trazo.uniform(210, 300)
    temblor = [pulso.uniform(0.9, 1.1) for _ in ondas]
    lienzo = [[1] * ANCHO for _ in range(ALTO)]

    def punto(t):
        apaga = 1 - 0.65 * t  # parte amplia y termina en una línea
        y = sum(a * k * math.sin(f * t * 2 + d) for (a, f, d), k in zip(ondas, temblor)) * apaga * 0.8
        return 25 + largo * t + vuelo * math.sin(ondas[1][1] * t * 2 + 1.2), ALTO / 2 + y

    for paso in range(1400):
        x, y = punto(paso / 1400)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                px, py = int(x) + dx, int(y) + dy
                if 0 <= px < ANCHO and 0 <= py < ALTO:
                    lienzo[py][px] = 0
    if trazo.random() < 0.6:  # algunas llevan rúbrica abajo
        base, inclina = trazo.randint(95, 112), trazo.uniform(-0.08, 0.04)
        for x in range(30, int(30 + largo * 0.8)):
            for dy in (0, 1):
                lienzo[min(ALTO - 1, int(base + inclina * x) + dy)][x] = 0
    return "data:image/png;base64," + base64.b64encode(_png(lienzo)).decode()
