# Fig.Feed Download

Programa para baixar vídeo, foto ou só o áudio de um link (Instagram, TikTok, YouTube, X, Pinterest, Facebook e mais de mil sites), com o visual do [Fig.Feed](https://jvpereira.cc).

- **Pelo programa:** abra, cole o link e escolha a qualidade.
- **Pelo site:** com o programa aberto (pode ficar só o ícone perto do relógio), a página [jvpereira.cc/#baixar](https://jvpereira.cc/#baixar) usa o programa para baixar.
- **Instagram:** fotos, carrosséis, stories, destaques e posts do perfil usam o [gallery-dl](https://github.com/mikf/gallery-dl) (Windows). Stories e destaques precisam do login de uma conta secundária, configurado pela página.
- Os arquivos vão para **Downloads/Fig.Feed**.

## Baixar

Veja a página [Releases](https://github.com/hakachi7/figfeed-download/releases/latest):

- Windows: `FigFeed-Download-Windows-Setup.exe`
- Mac (Apple Silicon e Intel): `FigFeed-Download-Mac-*.dmg`

O programa ainda não tem assinatura digital. Na primeira vez o Windows mostra "O Windows protegeu o computador": clique em **Mais informações → Executar assim mesmo**. No Mac: botão direito no app → **Abrir**.

## Créditos e licença

O Fig.Feed Download é baseado no **[ytDownloader](https://github.com/aandrew-me/ytDownloader)**, de Andrew, e é distribuído sob a mesma licença, **GPL-3.0** (veja `LICENSE`). O README original está em `README-ytDownloader.md`.

Mudanças do Fig.Feed: visual e nome, motor do site (`src/motor.js`, servidor só em `localhost:47777` que aceita pedidos apenas de jvpereira.cc), gallery-dl para o Instagram e instaladores próprios.

## Desenvolvimento

```
npm install
npm start
```

Para gerar uma versão nova: suba o número em `package.json` e envie para o ramo `release` (ou crie uma tag `vX.Y.Z`). O GitHub monta os instaladores sozinho (`.github/workflows/main.yml`).
