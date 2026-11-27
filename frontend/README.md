# Forreca — frontend

Interface em português com uma mesa Three.js, distribuição e embaralhamento animados, até sete lugares, mão privada, apostas, histórico, placar ao vivo e contador de cartas em quatro pilhas. A autenticação, as permissões e as regras ficam no backend Rust.

## Desenvolvimento

Use Node.js 22 ou posterior. Com o backend em `http://127.0.0.1:8080`:

```sh
npm install
npm run dev
```

Abra a URL mostrada pelo Vite. O proxy encaminha `/api` e o WebSocket para o backend; cookies e CSRF funcionam na mesma origem. Se a porta 5173 estiver ocupada e o Vite escolher outra, inclua essa origem exata em `FORRECA_ALLOWED_ORIGINS` no backend. O frontend não cria um administrador. Configure a conta inicial pelo backend e faça login com ela. As demais pessoas podem criar contas pelo formulário; o administrador escolhe de duas a sete contas para a mesa.

## Build

```sh
npm run build
```

O resultado fica em `dist/`. Para servir tudo na mesma origem pelo backend, configure `FORRECA_FRONTEND_DIR` com o caminho absoluto de `frontend/dist` e reinicie o servidor. O comando `npm run preview` serve apenas os arquivos de produção; use o backend para as rotas de API.

## Contrato e comportamento

- `GET /api/auth/me`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout` usam cookies de sessão `HttpOnly`; escritas autenticadas enviam `X-CSRF-Token`.
- `GET /api/users` e `POST /api/game/players` são exclusivos de administradores. O botão de configuração aparece apenas para esse perfil, antes de começar a partida.
- `GET /api/game` fornece o estado privado do usuário. `GET /api/game/ws` envia snapshots ao vivo; uma falha de WebSocket ativa polling e reconexão.
- O servidor aguarda cada aposta e jogada dos participantes humanos. Os bots escolhem suas próprias cartas. Ao fim do ciclo, cada jogador reage ao seu resultado antes da próxima distribuição.
- As cartas também são botões HTML acessíveis por teclado. Se WebGL não estiver disponível, os controles de jogo continuam utilizáveis.
- A preferência de movimento reduzido elimina o movimento das cartas.
- Administradores também podem escolher de um a seis bots em `Definir jogadores`. As ações dos bots são resolvidas pelo backend e chegam pelo mesmo WebSocket.
- O contador automático marca apenas a mão do usuário e `cards_seen` públicos do ciclo. A chance exibida é uma estimativa uniforme fornecida pelo servidor, não uma consulta às mãos ocultas. Clicar em uma carta muda para o modo manual; cartas marcadas ficam cinza e com escala de 90%. No modo manual, a estimativa usa a quantidade de cartas adversárias restantes e as marcações do usuário. O botão `Automático` restaura a leitura pública; um novo ciclo também restaura o modo automático.

## Regras exibidas

Baralho de 52 cartas com 2 baixo e ás acima do rei; ouro é trunfo permanente. É obrigatório seguir o naipe inicial quando possível, mesmo tendo ouro. Os turnos seguem no sentido anti-horário. Quem ganha a rodada recolhe um montinho separado e abre a próxima rodada do ciclo. O lugar 1 embaralha primeiro. O lugar 2, à direita, recebe a primeira carta, aposta e abre a primeira rodada. O baralho passa uma cadeira à direita a cada novo ciclo. Há 13 ciclos com 1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1 cartas por pessoa. Acerto da aposta vale `10 + aposta`; erro vale `−aposta`.

Fontes externas são opcionais: as fontes de sistema são usadas quando Google Fonts estiver indisponível. Todas as geometrias e texturas da mesa são geradas localmente.

Os personagens usam sete modelos RPG locais do KayKit, por Kay Lousberg, todos CC0: cavaleiro, mago, ladino, ladino encapuzado, bárbaro e dois esqueletos. Cada esqueleto é clonado de forma independente e recebe pose sentada, mãos acompanhando as cartas e reações ao resultado da aposta. A composição é embaralhada por partida e consistente entre observadores. Os arquivos preparados somam cerca de 1,9 MB; geometria e texturas são compartilhadas entre instâncias. Uma falha de carregamento mantém a mesa utilizável. Fontes, licenças originais, alterações de preparação e hashes estão em [ASSET_CREDITS.md](./ASSET_CREDITS.md), com os créditos incluídos no build em `/models/CREDITS.txt`.
