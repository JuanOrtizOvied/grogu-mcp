import { describe, it, expect } from 'vitest';
import { describirInteraccion, temaDeHerramienta } from './interacciones.js';

describe('temaDeHerramienta', () => {
  it.each([
    ['guardar_portafolio', 'portafolio'],
    ['buscar_producto', 'portafolio'],
    ['consultar_canon', 'canon'],
    ['mostrar_canon', 'canon'],
    ['registrar_conversacion', 'manifiesto'],
    ['entrevista_manifiesto', 'manifiesto'],
    ['algo_desconocido', 'otros'],
  ])('%s -> %s', (tool, tema) => {
    expect(temaDeHerramienta(tool)).toBe(tema);
  });
});

describe('describirInteraccion', () => {
  it.each([
    ['consultar_canon', { consulta: '¿conviene el oro?' }, 'Preguntó al canon: «¿conviene el oro?»'],
    ['mostrar_canon', { consulta: 'oro' }, 'Abrió el panel del canon: «oro»'],
    ['buscar_producto', { consulta: 'VOO' }, 'Buscó el producto: «VOO»'],
    ['guardar_portafolio', { posiciones: [{}, {}] }, 'Guardó su portafolio (2 posiciones)'],
    ['guardar_portafolio', { posiciones: [{}] }, 'Guardó su portafolio (1 posición)'],
    [
      'registrar_conversacion',
      { respuesta: 'largo plazo', siguiente_pregunta: '¿Y el riesgo?' },
      'Respondió: «largo plazo» · Se le preguntó: «¿Y el riesgo?»',
    ],
    ['registrar_conversacion', { omitir: true }, 'Prefirió no contestar'],
    ['restaurar_manifiesto', { version: 3 }, 'Restauró la versión 3 de su manifiesto'],
    ['algo_desconocido', {}, 'algo_desconocido'],
  ])('%s %j', (tool, args, texto) => {
    expect(describirInteraccion(tool, args)).toBe(texto);
  });

  it('tolerates old or malformed args', () => {
    expect(describirInteraccion('consultar_canon', { q: 'x' })).toBe('Preguntó al canon');
    expect(describirInteraccion('registrar_conversacion', null)).toBe('Actualizó la conversación del manifiesto');
    expect(describirInteraccion('guardar_portafolio', 'x')).toBe('Guardó su portafolio');
  });

  it('shortens long text', () => {
    const t = describirInteraccion('consultar_canon', { consulta: 'a'.repeat(500) });
    expect(t.length).toBeLessThan(250);
    expect(t).toContain('…');
  });
});
