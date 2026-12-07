# 第三方组件与字体

所有组件均随项目静态文件一起部署，正式使用时不从外部CDN加载。

## pdf-lib 1.17.1

- 作者：Andrew Dillon / Hopding及贡献者
- 许可：MIT，全文见 `public/vendor/pdf-lib-LICENSE.md`
- 来源：https://github.com/Hopding/pdf-lib
- 发布包：https://www.npmjs.com/package/pdf-lib/v/1.17.1

## @pdf-lib/fontkit 1.1.1

- 来源：https://github.com/Hopding/fontkit
- 基于 fontkit：https://github.com/foliojs/fontkit
- 许可：MIT，版权属于Devon Govett及贡献者；发布包元数据声明MIT。
- 发布包：https://www.npmjs.com/package/@pdf-lib/fontkit/v/1.1.1
- 部署文件：`public/vendor/fontkit.umd.min.js`

MIT许可：

Copyright (c) Devon Govett and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## 中文字体

- 原字体：Noto Sans SC，SIL Open Font License 1.1。
- 来源：https://github.com/google/fonts/tree/main/ofl/notosanssc
- 本项目将其wght轴固定为400，生成静态TrueType字体，改名为Class10001 Sans。
- 部署文件：`public/fonts/Class10001Sans.ttf`
- 许可全文：`public/fonts/OFL.txt`
- 改名字体仍按OFL 1.1发布；不得单独出售字体。

开发工具Wrangler及其依赖由npm安装，其许可证随依赖包提供；版本见package-lock.json。

## 系统标题书法字体

- 使用 Ma Shan Zheng（马善政楷书）的标题字符子集，重命名为 Class System Brush。
- 许可为 SIL Open Font License 1.1，见 public/fonts/ClassSystemBrush-OFL.txt。
- 来源 https://github.com/google/fonts/tree/main/ofl/mashanzheng 。
- 字体与网站一同部署，无需访问外部字体服务。
