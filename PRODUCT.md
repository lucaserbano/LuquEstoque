# Product

## Register

product

## Users

Um único usuário: o próprio autor. Toma várias medicações contínuas de uso
psiquiátrico (lítio, mirtazapina e outras), em doses diárias fixas. Abre o app
pelo ícone na tela de início do iPhone, em pé, com uma mão, tipicamente perto do
horário da dose — muitas vezes à noite, cansado.

O trabalho a ser feito é sempre um destes três, nesta ordem de frequência:

1. Conferir rápido se está tudo certo e sair.
2. Marcar que tomou.
3. Descobrir o que precisa comprar **antes** de acabar, e comprar tudo de uma vez.

Não é um app clínico nem um app para cuidadores. Não há outros usuários, não há
login, não há sincronia entre aparelhos além do backup manual.

## Product Purpose

Impedir dois fracassos concretos: ficar sem uma medicação contínua, e voltar da
farmácia tendo esquecido a metade.

O app calcula sozinho quanto resta de cada medicação a partir do tempo decorrido,
avisa com dias de antecedência, e agrupa numa única ida à farmácia tudo que vai
acabar em breve. Sucesso é o estoque nunca chegar a zero sem aviso — e o usuário
abrir o app menos, não mais.

## Brand Personality

Direto, eficiente, sem julgamento. Três palavras: **preciso, sóbrio, rápido.**

O app é um painel de controle, não um coach. Mostra o número e sai da frente.
Nada de frase motivacional, comemoração ou linguagem de cobrança — esquecer uma
dose já carrega culpa suficiente sem o software ajudar. Urgência é comunicada
pelo dado ("4 dias"), não pelo tom.

## Anti-references

- **Apps de hábito gamificados** (Habitica, Streaks): medalha, confete,
  comemoração. Aqui a sequência de dias é um número, não um troféu.
- **Apps clínicos de adesão**: linguagem médica, formulário longo, cadastro de
  princípio ativo e posologia. O usuário já sabe o que toma.
- **O dialeto "IA gerou isso"**: título com gradiente, tarja colorida na lateral
  dos cards, cartão idêntico repetido, emoji em todo rótulo. O app tinha os dois
  primeiros e eles foram removidos.
- **Neon genérico**: cor forte escolhida por parecer moderna. Aqui toda cor vem
  da logo, que é um artefato real do projeto.

## Design Principles

1. **A cor vem da logo, não do gosto.** A paleta inteira é amostrada de
   `Logo_LuquEstoque.png` — magenta, ciano, verde, amarelo. Nenhuma cor entra no
   sistema sem estar na marca.
2. **O número é a interface.** O dado mais importante de cada card é quantos dias
   faltam. Tudo mais é suporte e deve pesar menos.
3. **Status nunca é só cor.** Toda condição carrega rótulo em texto junto da cor,
   porque cor sozinha falha para daltônicos e sob sol forte.
4. **Não cobre o usuário.** Registrar um esquecimento não pode ser punitivo.
   Nenhuma tela repreende, nenhuma comemora.
5. **Funciona degradado.** Sem rede, sem servidor de push, sem Chart.js: o
   essencial — ver o estoque e marcar a dose — continua funcionando.

## Accessibility & Inclusion

- WCAG 2.1 AA. Texto normal ≥ 4.5:1, texto grande ≥ 3:1, verificado contra o
  fundo `#050505`.
- Alvos de toque ≥ 44×44pt: o app é usado com o polegar, em pé.
- `font-size: 16px` em todo input, para o Safari não dar zoom ao focar.
- `prefers-reduced-motion` respeitado em todas as transições.
- Interface só em português do Brasil; sem plano de i18n.
