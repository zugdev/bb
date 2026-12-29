# Instalar o bb do gus no seu PC

Este guia monta um bb só seu num PC Windows 11, com os plugins deste fork já instalados e controlado também pelo celular Android. A conta e as threads são suas e nada é compartilhado com o bb do gus. Quando ele muda o bb, o seu recebe a atualização.

## No PC

1. Instale o [Git for Windows](https://git-scm.com/download/win), que o bb usa para tudo que envolve Git.
2. Abra [bb for Windows](https://github.com/zugdev/bb/releases/tag/desktop-latest), baixe o `.exe` e rode. O instalador não é assinado, então o Windows mostra um aviso azul: clique em **Mais informações** e depois em **Executar assim mesmo**.
3. Instale a [CLI do Antigravity](https://antigravity.google/docs/cli) para usar o Gemini, rode `agy acp --login` no PowerShell e entre com a sua conta Google. O Antigravity já aparece na lista de provedores do bb e funciona depois disso.
4. Para ver no rodapé da barra lateral quanto do limite semanal do Gemini você já usou, ligue **Show 7 day usage in the sidebar footer** nas configurações do plugin Provider usage.

## No Android

1. No PC, abra **Settings → bb account** e entre. A conta é sua, criada com o seu GitHub.
2. Abra **Settings → Mobile**, baixe o APK do Android pelo link que aparece ali e instale no celular.
3. Em **Settings → Mobile**, clique em **Add mobile device** e leia o QR code com o app. O código vale 10 minutos e funciona uma vez.

O PC precisa estar ligado e com o bb aberto para o celular controlar as threads. O botão de café no rodapé impede o PC de dormir.

## Atualizações

Cada push do gus na `main` do zugdev/bb gera um instalador novo, e o bb oferece a atualização sozinho. Você não precisa baixar o `.exe` de novo.

## Pedir ou fazer mudanças

Para pedir uma mudança, fale com o gus. Para fazer você mesmo pelo bb:

1. Instale o [GitHub CLI](https://cli.github.com) e rode `gh auth login`.
2. Clone o repositório com `git clone https://github.com/zugdev/bb` e adicione a pasta como projeto no bb.
3. Abra uma thread nesse projeto e peça a mudança. O agente abre um PR no zugdev/bb, e o gus revisa e faz o merge. Depois disso ela chega para todo mundo como atualização.

## O que vem instalado

A lista fica em `bundled` no arquivo `scripts/fork-plugins.json`. `true` já vem ligado e `false` vem instalado e desligado:

1. Ligados: Assistant, Home, Inbox, Orchestrator, Parent link, Performance, Keep Awake toggle, Talk e Token usage, que mostra os gastos por provedor e por data.
2. Desligados: btw e Thread finder, que precisam da CLI do Claude. Ligue em **Settings → Installed plugins** se usar.
3. As finanças do Assistant vêm desligadas. Para ligar, rode `bb plugin config assistant set finances true` e reabra o bb.

Os outros plugins do repositório ficam de fora do instalador. Para incluir um, adicione o nome da pasta em `bundled`, coloque no `package.json` dele o script `prepare:bundled` igual ao dos outros e faça o merge.

## Ter um fork separado

Só vale a pena se você quiser um bb que não siga o do gus. Faça o fork do repositório, ligue os workflows na aba **Actions**, rode **Fork Windows installer** e instale o `.exe` das **Releases** do seu fork. Esse bb se atualiza pelo seu fork, e **Sync fork** traz as novidades do zugdev/bb.
