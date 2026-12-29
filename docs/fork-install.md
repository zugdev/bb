# Instalar o seu próprio bb a partir deste fork

Este guia monta um bb só seu num PC Windows 11, com os plugins deste fork já instalados e controlado também pelo celular Android. Cada pessoa tem o próprio fork, a própria conta e as próprias threads: nada é compartilhado com o bb de quem te mandou o link.

## No PC

1. Instale o [Git for Windows](https://git-scm.com/download/win), que o bb usa para tudo que envolve Git.
2. Abra [zugdev/bb](https://github.com/zugdev/bb) logado no seu GitHub, clique em **Fork** e crie o fork na sua conta.
3. No seu fork, abra a aba **Actions** e clique em **I understand my workflows, go ahead and enable them**, porque o GitHub desliga os workflows em forks novos.
4. Ainda em **Actions**, abra **Fork Windows installer**, clique em **Run workflow** e espere terminar.
5. Na página do seu fork, abra **Releases**, entre em **bb for Windows**, baixe o `.exe` e rode. O instalador não é assinado, então o Windows mostra um aviso azul: clique em **Mais informações** e depois em **Executar assim mesmo**.
6. Instale a [CLI do Antigravity](https://antigravity.google/docs/cli) para usar o Gemini, rode `agy acp --login` no PowerShell e entre com a sua conta Google. O Antigravity aparece no seletor de modelos do bb depois disso.
7. Para ver no rodapé da barra lateral quanto do limite semanal do Gemini você já usou, ligue **Show 7 day usage in the sidebar footer** nas configurações do plugin Provider usage.

## No Android

1. No PC, abra **Settings → bb account** e entre. A conta é sua, criada com o seu GitHub.
2. Abra **Settings → Mobile**, baixe o APK do Android pelo link que aparece ali e instale no celular.
3. Em **Settings → Mobile**, clique em **Add mobile device** e leia o QR code com o app. O código vale 10 minutos e funciona uma vez.

O PC precisa estar ligado e com o bb aberto para o celular controlar as threads. O botão de café no rodapé impede o PC de dormir.

## Mudar o bb pelo próprio bb

1. Instale o [GitHub CLI](https://cli.github.com) e rode `gh auth login`.
2. Clone o seu fork com `git clone https://github.com/<seu-usuario>/bb` e adicione a pasta como projeto no bb.
3. Abra uma thread nesse projeto e peça a mudança. O agente segue o `.bb/AGENTS.md`: abre o PR no seu fork e faz o merge quando os testes passam.
4. Cada merge na `main` gera um instalador novo, e o bb oferece a atualização sozinho.

Para receber as novidades do zugdev/bb, clique em **Sync fork** na página do seu fork. Isso também gera um instalador novo.

## O que vem instalado

A lista fica em `bundled` no arquivo `scripts/fork-plugins.json`. `true` já vem ligado e `false` vem instalado e desligado:

1. Ligados: Assistant, Home, Inbox, Orchestrator, Parent link, Performance, Keep Awake toggle e Talk.
2. Desligados: btw e Thread finder, que precisam da CLI do Claude, e Token usage, que só lê os logs do Claude Code e do Codex. Ligue em **Settings → Installed plugins** se usar algum deles.
3. As finanças do Assistant vêm desligadas. Para ligar, rode `bb plugin config assistant set finances true` e reabra o bb.

Os outros plugins do repositório ficam de fora do instalador. Para incluir um, adicione o nome da pasta em `bundled`, coloque no `package.json` dele o script `prepare:bundled` igual ao dos outros e faça o merge no seu fork.
