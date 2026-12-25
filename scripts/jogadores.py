#!/usr/bin/env python3
"""Importação dos jogadores para a D1, com pré-visualização.

Uso:
  python3 scripts/jogadores.py privado/jogadores.tsv            # só mostra a pré-visualização
  python3 scripts/jogadores.py privado/jogadores.tsv --sql F    # e escreve o SQL em F (fora do git)
  npx wrangler d1 execute torneio --remote --file F             # grava (depois de rever)

Ficheiro (TSV, sem cabeçalho): equipa <TAB> ordem no formulário <TAB> nome [<TAB> número da camisola].
- A equipa tem de ter o nome exatamente como na D1 (migração 0004).
- Só entram o nome e o número da camisola. O CC, o NIF e o telefone nunca entram: qualquer coluna a
  mais é recusada, e um "nome" com 6 ou mais algarismos seguidos também (parece um documento).
- Pode correr-se outra vez (por exemplo, quando chegarem os números): cada jogador tem uma referência
  estável (equipa + ordem), e o SQL atualiza o nome e o número em vez de duplicar.
"""
import re
import sys
import unicodedata

EQUIPAS = {
    'Arada Atlético Clube': 'A1', 'SoccerBock': 'A2', 'Peixaria Cardoso': 'A3', 'FC Ortiz Haircuts': 'A4',
    'Últimos do Bar': 'A5', 'Desportivo Ressaca': 'B1', 'Nagana FC': 'B2', 'Campo Grande FC': 'B3',
    'G.D.C.Guilhovai': 'B4', 'Legacy FC': 'C1', 'D Henrique': 'C2', 'CansadosFC': 'C3',
    # Nomes oficiais (corrigidos a 19/12), também aceites na coluna da equipa.
    'G.D.C. Guilhovai': 'B4', 'D. Henrique': 'C2', 'Cansados FC': 'C3',
    'Squadra Tuga by Just Club': 'C4',
    # Nome novo (26/12, a pedido da equipa).
    'Nagana': 'B2',
}
MAX_POR_EQUIPA = 12  # regulamento


def erro(msg):
    sys.exit(f'ERRO: {msg}')


def ler(caminho):
    jogadores = []
    with open(caminho, encoding='utf-8') as f:
        for n, linha in enumerate(f, 1):
            linha = linha.rstrip('\n')
            if not linha.strip():
                continue
            colunas = [c.strip() for c in linha.split('\t')]
            if len(colunas) not in (3, 4):
                erro(f'linha {n}: esperava 3 ou 4 colunas (equipa, ordem, nome[, número]), há {len(colunas)}.')
            equipa, ordem, nome = colunas[:3]
            numero = colunas[3] if len(colunas) == 4 and colunas[3] else None
            if equipa not in EQUIPAS:
                erro(f'linha {n}: equipa desconhecida "{equipa}".')
            if not ordem.isdigit() or not 1 <= int(ordem) <= MAX_POR_EQUIPA:
                erro(f'linha {n}: ordem "{ordem}" inválida (1 a {MAX_POR_EQUIPA}).')
            nome = unicodedata.normalize('NFC', re.sub(r'\s+', ' ', nome))
            if not 2 <= len(nome) <= 80 or re.search(r'\d{6,}|@', nome):
                erro(f'linha {n}: nome "{nome}" inválido (parece ter um documento, telefone ou email?).')
            if numero is not None and (not numero.isdigit() or not 0 <= int(numero) <= 99):
                erro(f'linha {n}: número da camisola "{numero}" inválido (0 a 99).')
            jogadores.append({'equipa': equipa, 'ref': f'{EQUIPAS[equipa]}-{int(ordem):02d}', 'nome': nome,
                              'numero': int(numero) if numero is not None else None})
    refs = [j['ref'] for j in jogadores]
    if len(set(refs)) != len(refs):
        erro('há jogadores repetidos (mesma equipa e ordem).')
    for e in EQUIPAS:
        nums = [j['numero'] for j in jogadores if j['equipa'] == e and j['numero'] is not None]
        if len(set(nums)) != len(nums):
            erro(f'{e}: números de camisola repetidos.')
    return jogadores


def previsualizar(jogadores):
    print(f'{len(jogadores)} jogadores em {len({j["equipa"] for j in jogadores})} equipas\n')
    for e, ref in sorted(EQUIPAS.items(), key=lambda x: x[1]):
        js = [j for j in jogadores if j['equipa'] == e]
        print(f'{ref} {e} ({len(js)})')
        for j in js:
            num = f'{j["numero"]:>2}' if j['numero'] is not None else ' –'
            aviso = ''
            if re.search(r'\s(?!dos?\b|das?\b|de\b|e\b)[a-zà-ú]', j['nome']):
                aviso = '  ← minúscula a meio do nome?'
            print(f'   {num}  {j["nome"]}{aviso}')
        if not js:
            print('   (sem jogadores)')


def sql(jogadores):
    q = lambda v: "'" + v.replace("'", "''") + "'"
    linhas = ['-- Gerado por scripts/jogadores.py. Contém dados pessoais: não entra no git.']
    for j in jogadores:
        num = 'NULL' if j['numero'] is None else str(j['numero'])
        linhas.append(
            'INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES '
            f"({q(j['ref'])}, (SELECT id FROM equipas WHERE ref = {q(EQUIPAS[j['equipa']])} AND teste = 0), {q(j['nome'])}, {num}) "
            'ON CONFLICT (ref, teste) DO UPDATE SET nome = excluded.nome, numero = excluded.numero;'
        )
    return '\n'.join(linhas) + '\n'


if __name__ == '__main__':
    if len(sys.argv) not in (2, 4) or (len(sys.argv) == 4 and sys.argv[2] != '--sql'):
        sys.exit(__doc__)
    jogadores = ler(sys.argv[1])
    previsualizar(jogadores)
    if len(sys.argv) == 4:
        with open(sys.argv[3], 'w', encoding='utf-8') as f:
            f.write(sql(jogadores))
        print(f'\nSQL escrito em {sys.argv[3]}')
