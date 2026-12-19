// Esquema (valibot) da regra das eliminatórias; a lógica está em eliminatorias-base.ts.
import * as v from 'valibot';
import { FASES_ELIMINATORIAS, type Regra } from './eliminatorias-base';

const MODO = v.picklist(['penaltis', 'prolongamento'] as const);

export * from './eliminatorias-base';


const LETRA = v.pipe(v.string(), v.regex(/^[A-H]$/, 'Grupo inválido.'));
const POSICAO = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(8));
const REF = v.pipe(v.string(), v.regex(/^[A-Z][A-Z0-9]{0,3}$/, 'Referência inválida (ex.: Q1, M1, F).'));
const INICIO = v.pipe(
  v.string(),
  v.regex(/^20\d\d-\d\d-\d\d(T\d\d:\d\d:00Z)?$/, 'Data inválida (AAAA-MM-DD ou AAAA-MM-DDTHH:MM:00Z).'),
  v.check((s) => {
    // Recusa datas que o Date "corrige" (ex.: 31 de novembro, 25:00).
    const completa = s.length === 10 ? `${s}T00:00:00Z` : s;
    const d = new Date(completa);
    return !Number.isNaN(d.getTime()) && d.toISOString() === completa.replace('Z', '.000Z');
  }, 'Data inexistente.'),
);
const esquemaLugar = v.union([
  v.strictObject({ grupo: LETRA, posicao: POSICAO }),
  v.strictObject({ melhor: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(8)) }),
  v.strictObject({ vencedor: REF }),
  v.strictObject({ vencido: REF }),
]);
export const esquemaRegra = v.strictObject({
  versao: v.literal(1),
  provisorio: v.boolean(),
  apurados: v.record(LETRA, v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(8))),
  repescagem: v.nullable(
    v.strictObject({
      grupos: v.pipe(v.array(LETRA), v.minLength(2), v.maxLength(8)),
      posicao: POSICAO,
      quantos: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(4)),
    }),
  ),
  jogos: v.pipe(
    v.array(v.strictObject({ ref: REF, fase: v.picklist(FASES_ELIMINATORIAS), inicio: INICIO, casa: esquemaLugar, fora: esquemaLugar })),
    v.minLength(1),
    v.maxLength(31),
  ),
  desempate: v.optional(
    v.strictObject({
      oitavos: v.optional(MODO),
      quartos: v.optional(MODO),
      meias: v.optional(MODO),
      terceiro: v.optional(MODO),
      final: v.optional(MODO),
    }),
  ),
});
// O esquema e os tipos da parte pura têm de dizer o mesmo (erro de compilação se divergirem).
type Igual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _mesmaForma: Igual<v.InferOutput<typeof esquemaRegra>, Regra> = true;
void _mesmaForma;

