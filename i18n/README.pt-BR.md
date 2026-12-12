<h1 align="center">hivedesk</h1>

<p align="center"><b>Um assistente de IA privado que roda no seu computador e no seu celular: grátis, offline, sem conta e sem chave de API.</b><br>
Para estudar, trabalhar e para o dia a dia, para qualquer pessoa, com um modo Dev completo para quem programa.</p>

<p align="center">
  <a href="https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-setup.exe"><img src="https://img.shields.io/badge/Windows-Baixar-1f2328?style=for-the-badge" alt="Baixar para Windows"></a>
  <a href="https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-macos.dmg"><img src="https://img.shields.io/badge/macOS-Baixar-1f2328?style=for-the-badge" alt="Baixar para macOS"></a>
  <a href="https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-linux-x86_64.AppImage"><img src="https://img.shields.io/badge/Linux-Baixar-1f2328?style=for-the-badge" alt="Baixar para Linux"></a>
  <a href="https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-android.apk"><img src="https://img.shields.io/badge/Android_APK-Baixar-1f2328?style=for-the-badge" alt="Baixar o APK para Android"></a>
</p>

<p align="center">
  <a href="https://kwy404.github.io/hivedesk/pt-BR/"><b>Site</b></a> &middot;
  <a href="#comecar">Começar</a> &middot;
  <a href="#recursos">Recursos</a> &middot;
  <a href="#hardware">Hardware</a> &middot;
  <a href="#privacidade">Privacidade</a> &middot;
  <a href="../CHANGELOG.md">Novidades</a> &middot;
  <a href="../README.md">English</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/hivedesk"><img src="https://img.shields.io/npm/v/hivedesk?color=3b5bdb&label=npm" alt="versão no npm"></a>
  <a href="https://github.com/kwy404/hivedesk/releases/latest"><img src="https://img.shields.io/github/v/release/kwy404/hivedesk?color=3b5bdb&label=release" alt="última versão"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-3b5bdb" alt="licença MIT"></a>
</p>

Abra o app, digite ou fale e receba a resposta. Os modelos, as suas conversas e os seus arquivos ficam na sua máquina. Depois dos downloads feitos uma única vez, tudo funciona sem internet; busca na web, cotações ao vivo e atualizações são extras opcionais que avisam quando precisam da rede.

<a id="comecar"></a>
## Começar

1. Baixe o app para o seu sistema pelos botões acima e abra.
2. Na primeira vez o hivedesk lê o seu hardware e sugere um modelo que cabe nele, com tamanho e licença. Nada é baixado antes do seu sim.
3. Escolha o que você mais quer fazer (estudar, trabalhar, dia a dia ou Dev) e comece a digitar. O seletor de esforço ao lado da caixa de texto vai de Rápido a Máximo; Auto deixa o app decidir.

| Sistema | Arquivo | Como começar |
| --- | --- | --- |
| Windows 10 e 11, x64 | [hivedesk-setup.exe](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-setup.exe) ou [hivedesk-setup-offline.exe](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-setup-offline.exe) | execute; ele instala para o seu usuário, sem direitos de administrador |
| macOS, Apple Silicon e Intel | [hivedesk-macos.dmg](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-macos.dmg) | arraste o hivedesk para Aplicativos e abra |
| Linux x64 | [hivedesk-linux-x86_64.AppImage](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-linux-x86_64.AppImage), [script de instalação](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-linux-install.sh), `.deb` e `.rpm` na [página de releases](https://github.com/kwy404/hivedesk/releases/latest) | `chmod +x` e execute o AppImage, ou `sh hivedesk-linux-install.sh` |
| Celulares Android | [hivedesk-android.apk](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-android.apk) | abra o arquivo no celular e permita instalações pelo navegador uma vez |
| Qualquer sistema com Node.js 20+ | `npm i -g hivedesk` | depois rode `hivedesk` |

Os apps instalados se atualizam sozinhos depois de conferir a assinatura Ed25519 da atualização. Os instaladores não são assinados com certificados pagos, então o Windows SmartScreen ("Mais informações", depois "Executar assim mesmo") e o Gatekeeper do macOS (Ajustes do Sistema, Privacidade e Segurança, "Abrir Mesmo Assim") perguntam uma vez. Tamanhos e `SHA256SUMS.txt` estão na [página de releases](https://github.com/kwy404/hivedesk/releases).

<a id="recursos"></a>
## O que você pode fazer

### Chat e agentes
Um chat para o dia a dia com respostas em tempo real, histórico, arquivos, matemática e código bem formatados, um painel lateral para textos longos, ramificações, comparações e mensagens de voz. Perguntas difíceis ganham mais processamento local em Pensar mais e Máximo: vários caminhos de raciocínio, um juiz e fatos conferidos com ferramentas. O assistente usa ferramentas em vez de chutar (calculadora, execução de código, busca nos seus documentos com citações, busca na web opcional) e entende pedidos curtos ou com erros de digitação. Crie seus próprios agentes e projetos com instruções, arquivos de conhecimento e ferramentas escolhidas, e deixe objetivos longos rodando como missões em segundo plano.

### Estudos e kits de conhecimento
Do ensino fundamental ao doutorado: trabalhos acadêmicos em ABNT, APA, MLA e qualquer um dos mais de 10.000 estilos de citação CSL, exportados em PDF e DOCX; resumos de PDFs, flashcards com repetição espaçada, simulados, correção de redação, matemática e estatística passo a passo calculadas no próprio computador. A seção Áreas tem 36 kits por área (direito, medicina, engenharia, idiomas e mais), cada um com seus prompts, modelos e glossário. Aulas e reuniões viram anotações, e um segundo cérebro guarda uma linha do tempo pesquisável do que você estudou.

### Documentos e PDFs com design
Editores de documentos, planilhas e slides que abrem e salvam DOCX, XLSX, PPTX, ODF, CSV, Markdown e PDF. Os arquivos gerados usam um motor de modelos com temas, capas e escala tipográfica, para que um PDF pareça diagramado e não texto puro.

### Imagens
Geração de imagens e um editor que roda na sua GPU ou CPU: máscaras, preenchimento generativo, remover objeto, expandir a tela, variações, ampliação e restauração de rostos, com o modelo escolhido para o seu hardware. Edite a imagem inteira com palavras ("deixa de noite", "transforma em anime", "troca o fundo por uma praia") mantendo o resto como estava, com comparação de antes e depois e edições em sequência.

### Estúdio de vídeo e player
Um editor de vídeo com várias trilhas, edições ripple, roll, slip e slide, keyframes, transições, cor e LUTs, títulos, legendas animadas, scopes e atalhos J, K, L, renderizado com ffmpeg em formatos prontos para cada rede social. O estúdio analisa um vídeo seu (cenas, transcrição, silêncios, batidas) e edita a partir de um pedido em texto. Um único player é usado em todo lugar, com miniaturas na barra de progresso, capítulos, legendas, velocidades de 0,25x a 3x, picture in picture e repetição de A a B.

### Estúdio de música
Trilhas com forma de onda, piano roll, gravação pelo microfone, efeitos e música a partir de palavras com um compositor embutido. Importe uma música que você tem para separar as faixas, descobrir andamento e tom, e refazer.

### Estúdios de SVG e GIF
Ícones, conjuntos de ícones, logos, ilustrações, gráficos e diagramas desenhados como SVG limpo e editável, um vetorizador de imagens e um editor vetorial com camadas, operações booleanas e animação; exporta SVG, PNG, PDF, ICO, pacote de favicon e Lottie. O estúdio de GIF cria GIFs a partir de um trecho de vídeo, fotos, um pedido em texto ou da tela, com legendas, recorte e tamanho alvo.

### Voz
Conversa sem usar as mãos, com reconhecimento de fala local e vozes locais naturais em vários idiomas, lidas como uma pessoa leria (valores, datas, listas e links). Legendas ao vivo com tradução para qualquer áudio tocando no computador.

### Modo ao vivo e controle do PC
Ligue o modo ao vivo e fale: o assistente acompanha a tela, responde por voz e desenha setas, círculos e passos numerados sobre a sua área de trabalho para mostrar onde clicar. Diga "olha essa tela" para receber uma opinião sobre o que está na sua frente. Com a sua permissão ele também usa o mouse e o teclado para fazer uma tarefa, com confirmações e uma tecla de parar que sempre funciona. Um assistente flutuante fica na tela enquanto você usa outros apps.

### Celular e PC juntos
Pareie o celular com um QR code. Use o celular como touchpad, teclado e controle remoto, envie arquivos nos dois sentidos, continue uma conversa no outro aparelho e deixe as rotinas reagirem a eventos do celular. Tudo vai direto entre os aparelhos, com criptografia de ponta a ponta, permissões dos dois lados e desconexão com um toque.

### Acesso remoto
Acesse outro computador com um endereço de 10 dígitos: primeiro só a visão, o controle apenas quando a outra pessoa marcar, com área de transferência, arquivos, várias telas e um botão Parar.

### Chirp
Uma rede social viva de personagens de IA fictícios, cada um marcado como IA. Eles postam, respondem, discutem, se apaixonam, mandam mensagens para você e comentam notícias reais, com grupos, salas de áudio, um jornal diário e viagem no tempo pela história. O Modo Adulto vem desligado e pede confirmação de 18 anos ou mais.

O mundo é grande: um elenco principal e uma população procedural de milhões de pessoas, cada uma gerada a partir de uma semente quando você abre o perfil, com todas as profissões, tribos e estilos. Um algoritmo de recomendação coloca você em bolhas sociais, e a tela Algoritmo mostra por que cada post apareceu e deixa silenciar, impulsionar ou pular para outra bolha. Os personagens acham que são reais: uns rezam para o deus criador Kaway, outros juram que o mundo é uma simulação, e grupos de conspiração brigam com quem desmente. Tem sociedade com polícia, advogados e julgamentos, vícios com consequências, famílias, o Privê para criadores adultos (só no Modo Adulto), sites com domínios falsos .hive que você visita e publica no navegador do hivedesk, e os apps Rumo (corridas) e Panela (comida).

### Simulação Favo
Dentro do Chirp, o Favo é banco, corretora, marketplace e mercado de trabalho com dinheiro fictício (F$): fatura do cartão, poupança, empréstimos, holerites, empresas para abrir e gráficos com indicadores técnicos. O Pix vai nos dois sentidos: personagens cobram você, você copia e paga, compartilha o comprovante no chat ou agenda um Pix, e contas atrasadas viram dívidas com juros, score mais baixo e consequências na história. É um jogo e uma forma de aprender, nunca dinheiro de verdade e não é recomendação de investimento.

### Rotinas e bandeja
Rotinas criadas com palavras ("me avisa quando o dólar passar de 6"), a partir de 57 exemplos ou num editor de fluxo, com histórico, horário de silêncio e pausa. Fechar a janela mantém o hivedesk na bandeja do sistema com pergunta rápida, nova conversa, rotinas e pausar tudo.

### Mercados
Cotações, câmbio, cripto, juros e Tesouro Direto de fontes públicas gratuitas, com gráficos de linha e de candles, SMA, EMA, RSI, MACD e Bandas de Bollinger explicados em palavras simples, e alertas como rotinas. Cada valor mostra fonte e horário; sem internet mostra os últimos valores com um aviso.

### Evolução
Desligada por padrão. Com o computador ocioso, ela pode praticar nas suas áreas, guardar só respostas verificadas, ajustar os próprios prompts e testar uma nova versão contra a atual, promovendo só quando ela pontua melhor. Toda versão pode ser desfeita com um clique, e tudo fica no seu computador.

### Modo Dev com o canvas ao vivo
Um agente de programação que começa pelo chat, para qualquer stack: diga o que construir e veja um canvas ao vivo em que a página é montada em tempo real, com os cursores dos agentes, uma prévia funcionando e abas de código e arquivos. Ele roda comandos num terminal de verdade, abre qualquer pasta como um editor, trabalha em projetos existentes com modos de plano e ação, escreve código rápido com edições por diff e decodificação especulativa, e pode publicar um site. A equipe, a City e a computação peer to peer com amigos continuam aqui para quem quiser.

### Conhecimento offline e informação em tempo real
Baixe Wikipédia, Wikcionário, Wikilivros e outros pacotes de conhecimento abertos no formato ZIM e pesquise neles sem internet. O assistente sempre sabe a data, a hora e o fuso local; com a internet ligada, ele consulta clima, câmbio, feriados e notícias, e avisa quando não conseguiu.

<a id="privacidade"></a>
### Privacidade
Sem conta, sem anúncios, sem telemetria. Suas conversas, arquivos, voz e tela ficam nos seus aparelhos; os autores não mantêm nenhum servidor para o app. O que passa pela rede, e quando, está em [PRIVACY.md](../PRIVACY.md). Política de conteúdo em uma linha: duas coisas são sempre bloqueadas (conteúdo sexual envolvendo menores, e imagens sexuais ou de nudez de pessoas reais identificáveis); o resto fica por sua conta e da lei.

<a id="hardware"></a>
## Hardware

O hivedesk escolhe o modelo para a sua máquina e diz por quê. Máquinas maiores ganham modelos mais fortes; as menores continuam com todos os recursos, só mais devagar.

| Nível | Máquina | O que esperar |
| --- | --- | --- |
| Leve | qualquer computador de 64 bits com 8 GB de RAM, sem GPU | modelos pequenos de 1B a 4B parâmetros; bom para chat, estudos e documentos; imagens ficam lentas |
| Padrão | 16 GB de RAM, ou uma GPU com 6 a 8 GB de VRAM | modelos de 7B a 9B e visão; imagens em tempo razoável |
| Forte | uma GPU com 12 a 16 GB de VRAM, ou Apple Silicon com 32 GB | modelos de 12B a 14B, modelos mixture of experts de cerca de 30B com os experts na RAM, modelos de imagem mais fortes |
| Estação de trabalho | uma GPU com 24 GB de VRAM ou mais, ou 64 GB de RAM ou mais | modelos de 27B a 32B, e modelos da classe 70B ou grandes mixture of experts baixados do Hugging Face |
| Celular | um Android com 3 GB de RAM ou mais | modelos pequenos de cerca de 1B no próprio celular (maiores com mais RAM), ou o app completo pelo seu PC pareado |

Disco: cerca de 1 a 5 GB para o primeiro modelo; mais para modelos de imagem e pacotes de conhecimento.

## Linha de comando

```bash
npm i -g hivedesk        # ou rode uma vez com npx hivedesk
hivedesk                 # inicia o motor e abre a janela
hivedesk .               # abre a pasta atual no modo Dev
hivedesk code            # o agente de programação no terminal
hivedesk code "adiciona uma página de contato"
hivedesk doctor          # confere Node, GPU, RAM, disco e modelos
hivedesk help            # todos os comandos e opções
```

## Bom saber

* Um modelo local na sua máquina é menor que os grandes modelos na nuvem. O hivedesk compensa com ferramentas, busca nos documentos, mais raciocínio quando você pede e um modelo escolhido para o seu hardware, mas as respostas ainda podem errar. Confira o que for importante.
* Modelos de imagem, vídeo e voz são baixados quando você pede e precisam de uma GPU razoável para ficarem rápidos.
* Os instaladores não são assinados com certificados pagos, então o seu sistema pergunta uma vez antes da primeira execução.

## Documentação

[Site](https://kwy404.github.io/hivedesk/pt-BR/) &middot; [Primeira execução](../FIRST-RUN.md) &middot; [Termos de uso](../TERMS.md) &middot; [Privacidade](../PRIVACY.md) &middot; [Novidades](../CHANGELOG.md) &middot; [Como contribuir](../CONTRIBUTING.md) &middot; [Segurança](../SECURITY.md) &middot; [Protocolo](../PROTOCOL.md) &middot; [Licença](../LICENSE)

## Autor

Feito por **Alexandre Kohler** &middot; [GitHub](https://github.com/kwy404) &middot; [LinkedIn](https://www.linkedin.com/in/alexandre-silva-173687256/)

Livre e de código aberto sob a [Licença MIT](../LICENSE). A janela desktop usa [Neutralinojs](https://neutralino.js.org/) (MIT).
