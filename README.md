![Pauta para equipes — tarefas multiusuário ao vivo](.github/banner.png)

# Pauta para equipes — tarefas multiusuário ao vivo

[![Testes](https://github.com/CodeWhispering/team-task-manager/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/team-task-manager/actions/workflows/testes.yml)

Gerenciador de tarefas para equipes:

- **contas** com senha (scrypt) e sessão em cookie;
- **equipes com papéis**: dono, membro, leitor;
- **convite por link**, que expira e tem limite de usos;
- **quadro** com arrastar e soltar, e **lista** com filtros;
- **responsáveis**, prazos, prioridades e etiquetas;
- **comentários com @menção**;
- **histórico** de quem mudou o quê;
- **notificações**;
- **atualização ao vivo** entre as pessoas, mostrando quem está vendo o quadro agora.

Quando duas pessoas editam a mesma tarefa ao mesmo tempo, **edições em campos diferentes se juntam**. Edições no mesmo campo **avisam quem mudou e deixam você escolher**: ninguém perde trabalho em silêncio.

O front é **React + TypeScript** (Vite). O back é **Node.js** com SQLite embutido (`node:sqlite`), sem dependências de servidor. As mudanças chegam aos outros por **Server-Sent Events**.

> **Nível 3 da série Pauta.** O [task-manager](https://github.com/CodeWhispering/task-manager) (nível 1) guardava tudo no navegador, e a [api-task-manager](https://github.com/CodeWhispering/api-task-manager) (nível 2) levou as tarefas para uma API com banco e ETag. Aqui o mesmo cadastro rápido em linguagem natural (`Revisar contrato sexta !alta #juridico`) ganha pessoas: `@bruno` atribui a tarefa.

![Quadro da Ana recebendo, ao vivo, a mudança que o Bruno fez em outra janela](screenshots/desktop.png)

> **As capturas usam dados inventados.** O `npm run demo` cria uma equipe com três pessoas fictícias (Ana, dona; Bruno, membro; Carla, leitora) e tarefas, pelas mesmas funções da API. Só na demonstração, a tela de entrada tem um botão para entrar como cada pessoa. Abra duas janelas para ver uma mudar a outra. Nas capturas, a segunda janela é o Bruno, controlado pelo Playwright. A tela avisa que é uma demonstração.

| Edição simultânea no mesmo campo | @menção nos comentários |
|---|---|
| ![Conflito](screenshots/conflito.png) | ![Menção](screenshots/mencao.png) |

| Pessoas e convite | Entrada (demonstração) |
|---|---|
| ![Pessoas](screenshots/pessoas.png) | ![Entrar](screenshots/entrar.png) |

![Celular](screenshots/mobile.png)

## Fluxo principal

![Fluxo: entrar, quadro recebendo mudança ao vivo, conflito de edição, menção e papéis](.github/fluxo.gif)

## O que muda em relação aos níveis 1 e 2

| | task-manager | api-task-manager | Este projeto |
|---|---|---|---|
| Onde ficam os dados | Navegador | API com SQLite | API com SQLite |
| Pessoas | Uma | Uma (token) | Contas, equipes, papéis e convites |
| Edição ao mesmo tempo | — | ETag: a segunda edição é recusada | **Mesclagem por campo**: só conflita se mexeu no mesmo campo |
| Tempo real | — | — | Server-Sent Events, com presença e destaque do que mudou |
| Conversa | — | — | Comentários, @menções e notificações |
| Quadro | Lista | Lista | Quadro com arrastar e soltar, mais a lista |

## As regras

| Regra | Como funciona |
|---|---|
| **Papéis** | Leitor vê tudo e não muda nada. Membro cria, edita, move e comenta. Dono também gerencia pessoas, papéis e convites. Quem não é da equipe recebe `404`, e não `403`: nem fica sabendo que a equipe existe. |
| **Sempre um dono** | Não dá para rebaixar nem tirar o último dono, nem ele sair. Quem sai ou é removido deixa as tarefas sem responsável. |
| **Convite** | Link com um token aleatório de 256 bits; no banco fica só o SHA-256. Vale 7 dias e 1, 5 ou 20 usos, e pode ser cancelado. Usado, vencido ou cancelado responde `410` com uma mensagem clara. |
| **Edição simultânea** | Cada salvamento grava quais campos mudaram em cada versão. O cliente manda a versão em que se baseou. Se depois dela outra pessoa mudou **outros** campos, as duas edições valem (“salvo junto com as mudanças de outra pessoa”). Se mudou o **mesmo** campo, a API responde `409` com os campos, o valor atual e quem mudou. A tela deixa “usar o que já está salvo” ou “manter o meu e salvar por cima”. |
| **Ao vivo** | Um fluxo de eventos por equipe: tarefa criada, mudada, movida ou excluída, comentários e quem está vendo o quadro. No quadro dos outros, o cartão alterado fica destacado com “Bruno mudou agora”. No detalhe aberto, o que a outra pessoa mudou entra nos campos que você não está editando. |
| **Ordem no quadro** | Soltar um cartão entre dois outros grava a posição como a média das vizinhas, sem reescrever a coluna inteira. |
| **@menção** | `@bruno` (primeiro nome, sem acento) notifica quem é da equipe. Menção repetida não duplica. Quem é responsável ou criou a tarefa fica sabendo de comentários. Quem age nunca é notificado de si mesmo. |
| **Segurança** | Sessão em cookie `HttpOnly; SameSite=Lax` (`Secure` com `COOKIE_SECURE=true`). Toda mudança exige o cabeçalho `X-Requested-With` e a origem do próprio app (CSRF). O login dá a mesma resposta e gasta o mesmo tempo para e-mail inexistente ou senha errada. |

## Como rodar

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto com os dados de demonstração.

Requer **Node.js 22.13 ou mais novo**. Funciona no Windows, macOS e Linux.

```bash
npm install
npm run build && npm run demo  # demonstração em http://127.0.0.1:3066 (abra em duas janelas)
cp .env.example .env           # para uso real
npm run dev                    # API na porta 3066 + Vite em http://localhost:5173
npm run build && npm start     # http://127.0.0.1:3066
```

Para uso real, crie a conta, crie a equipe e mande o link de convite (em **Pessoas e convites**) para quem vai participar. Os dados ficam em `data/pauta.db`, que está no `.gitignore`. Em produção, rode atrás de HTTPS com `COOKIE_SECURE=true`.

## API

Todas as rotas que mudam algo pedem `X-Requested-With: fetch`; a sessão vai no cookie.

| Método | Rota | O que faz |
|---|---|---|
| POST · DELETE | `/api/conta`, `/api/sessao` | Criar conta, entrar, sair |
| GET · POST | `/api/equipes[/:id]` | Equipes, pessoas e o seu papel |
| PATCH · DELETE | `/api/equipes/:id/membros/:pessoa` | Mudar papel (dono), remover ou sair |
| GET · POST · DELETE | `/api/equipes/:id/convites[/:id]` | Convites (dono) |
| GET · POST | `/api/convites/:token[/aceitar]` | Ver e aceitar um convite |
| GET · POST | `/api/equipes/:id/tarefas` | Lista (`responsavel=eu\|ninguem\|id`, `atrasadas=1`, `etiqueta`, `q`); criar com campos ou `{ texto }` em linguagem natural |
| PATCH | `/api/equipes/:id/tarefas/:id` | Editar com `{ ..., base: versão }`. Responde `{ task, merged }` ou `409` |
| POST | `/api/equipes/:id/tarefas/:id/mover` | `{ status?, antes?, depois?, base }` |
| GET · POST | `/api/equipes/:id/tarefas/:id/comentarios` | Comentários e @menções |
| GET | `/api/equipes/:id/atividade[?tarefa=]` | Histórico |
| GET | `/api/equipes/:id/eventos` | Server-Sent Events: `tarefa`, `tarefa_excluida`, `comentario`, `presenca`, `equipe`, `notificacao` |
| GET · POST | `/api/notificacoes`, `/api/notificacoes/lidas` | Notificações e marcar como lidas |

## Arquitetura

```mermaid
flowchart LR
  A["Navegador da Ana"] -->|"PATCH com versão-base"| API["server/app.js"]
  B["Navegador do Bruno"] -->|"PATCH com versão-base"| API
  API --> R["rules.js<br/>papéis e permissões"]
  API --> T["team.js<br/>campos mudados por versão"]
  T --> DB[("SQLite")]
  T -->|"409 se mudou o mesmo campo"| A
  T -->|"SSE por equipe"| A
  T -->|"SSE por equipe"| B
```

## Decisões técnicas

- Cada versão guarda **quais campos mudaram**: edições em campos diferentes se juntam; no mesmo campo viram `409` com o valor atual e quem mudou.
- Tempo real por **SSE** (um fluxo por equipe); as mudanças vão pelo HTTP normal, então não precisa de WebSocket.
- Quem não é da equipe recebe `404`, não `403`: nem fica sabendo que ela existe.
- Posição no quadro como média das vizinhas: mover um cartão grava uma linha, não a coluna inteira.
- Convite com token de 256 bits guardado só como SHA-256, com validade e número de usos.

## Estrutura

```
server/
  team.js     contas, equipes, papéis, convites, tarefas com versões por campo, comentários, atividade, notificações
  app.js      rotas, cookie e CSRF, eventos ao vivo e presença
  shared/     cadastro rápido em linguagem natural e datas (da série Pauta)
src/
  pages/Board.tsx            quadro e lista, arrastar, eventos ao vivo
  components/TaskDrawer.tsx  detalhe, mesclagem e conflito, comentários com @
  pages/People.tsx, Teams.tsx, Auth.tsx, Invite.tsx, components/Bell.tsx
```

## Testes

```bash
npm test
```

São 20 testes:

- **regras**:
  - contas (e-mail sem diferença de maiúsculas, mesma resposta para erro de login);
  - papéis;
  - último dono;
  - convites (hash, validade, usos, cancelamento);
  - cadastro rápido com `@pessoa`;
  - edição simultânea (junta campos diferentes, `409` no mesmo campo);
  - posição no quadro, filtros e exclusão;
  - menções e notificações sem duplicar;
  - histórico;
- **API**: cookie `HttpOnly`, CSRF por cabeçalho e por origem, convite, eventos ao vivo com presença entrando e saindo, `409` com detalhes, sair;
- **interface React** com Testing Library e duas pessoas de verdade:
  - entrar;
  - cadastro rápido;
  - mudança do Bruno chegando ao vivo na tela da Ana;
  - conflito e escolha;
  - @menção notificando;
  - leitora sem edição.

O arrastar e soltar do quadro usa o arrastar nativo do navegador e não tem teste automático; a posição gravada ao soltar é coberta pelo teste das regras. Pelo teclado, a situação muda no detalhe da tarefa.

## Projetos relacionados

A mesma ideia (o app de tarefas "Pauta") cresceu em três etapas, cada uma mostrando uma camada diferente:

- [#16 Gerenciador de tarefas](https://github.com/CodeWhispering/task-manager): só no navegador: interface, cadastro rápido em linguagem natural e dados guardados no próprio navegador.
- [#28 API de tarefas](https://github.com/CodeWhispering/api-task-manager): o back-end: API REST com SQLite e proteção contra duas edições ao mesmo tempo (ETag/If-Match).
- **#96 Pauta para equipes: tarefas multiusuário (este):** o produto multiusuário: equipes, papéis, atualização ao vivo e junção de edições simultâneas campo a campo.

## Licença

MIT
