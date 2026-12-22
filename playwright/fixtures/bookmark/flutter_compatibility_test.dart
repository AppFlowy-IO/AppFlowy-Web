// Run from AppFlowy-Premium/frontend/appflowy_flutter (see the parity notes).
import 'dart:convert';
import 'dart:io';

import 'package:appflowy/core/config/kv.dart';
import 'package:appflowy/env/cloud_env.dart';
import 'package:appflowy/env/backend_env.dart';
import 'package:appflowy/plugins/document/application/document_data_pb_extension.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/link_embed/link_embed_block_component.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/link_preview/custom_link_parser.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/link_preview/custom_link_preview_block_component.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/link_preview/shared.dart';
import 'package:appflowy/startup/startup.dart';
import 'package:appflowy_backend/log.dart';
import 'package:appflowy_backend/protobuf/flowy-document/protobuf.dart';
import 'package:appflowy_editor/appflowy_editor.dart';
import 'package:appflowy_ui/appflowy_ui.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final fixtures =
      jsonDecode(
            File(
              const String.fromEnvironment('BOOKMARK_FIXTURES'),
            ).readAsStringSync(),
          )
          as List;
  setUpAll(() async {
    Log.shared.disableLog = true;
    SharedPreferences.setMockInitialValues({});
    EasyLocalization.logger.enableLevels = [];
    await EasyLocalization.ensureInitialized();
  });
  setUp(() async {
    await getIt.reset();
    getIt.registerSingleton<KeyValueStorage>(DartKeyValue());
    getIt.registerSingleton<AppFlowyCloudSharedEnv>(
      AppFlowyCloudSharedEnv(
        authenticatorType: AuthenticatorType.local,
        appflowyCloudConfig: AppFlowyCloudConfiguration.defaultConfig(),
      ),
    );
    for (final fixture in fixtures) {
      final url = jsonDecode(fixture['data'] as String)['url'] as String;
      if (url.isEmpty) continue;
      await LinkInfoCache.set(
        Uri.parse(url),
        LinkInfo(
          url: url,
          title: 'Example article',
          description: 'Description',
        ),
      );
    }
  });
  tearDown(() async => getIt.reset());

  for (final fixture in fixtures) {
    for (final dark in [false, true]) {
      testWidgets(
        'Web bookmark data renders and saves in Flutter: ${fixture['name']} dark=$dark',
        (tester) async {
          final raw = fixture['data'] as String;
          final expected = jsonDecode(raw) as Map<String, dynamic>;
          final node = BlockPB(
            id: 'bookmark',
            ty: 'link_preview',
            data: raw,
          ).toNode(meta: MetaPB());
          final editor =
              EditorState(
                  document: Document(root: pageNode(children: [node])),
                )
                ..editorStyle = const EditorStyle.desktop()
                ..editable = false;
          await tester.pumpWidget(
            AppFlowyTheme(
              data: dark
                  ? AppFlowyDefaultTheme().dark()
                  : AppFlowyDefaultTheme().light(),
              child: MaterialApp(
                home: Scaffold(
                  body: Provider<EditorState>.value(
                    value: editor,
                    child: SizedBox(
                      width: 600,
                      child: expected['preview_type'] == 'embed'
                          ? LinkEmbedBlockComponent(node: node)
                          : CustomLinkPreviewBlockComponent(node: node),
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
          expect(node.attributes['url'], expected['url']);
          expect(node.attributes['caption'], expected['caption']);
          expect(jsonDecode(node.toBlock().data), expected);
          if ((expected['url'] as String).isNotEmpty)
            expect(find.text('Example article'), findsWidgets);
          if (expected['caption'] != null &&
              (expected['url'] as String).isNotEmpty) {
            final caption = tester.widget<TextField>(find.byType(TextField));
            expect(caption.controller?.text, expected['caption']);
            expect(caption.readOnly, isTrue);
          }
          await tester.pumpWidget(const SizedBox.shrink());
          // Production Flutter writes must preserve the Web link identity and
          // be readable on Web again, not merely survive a read-only mount.
          editor.editable = true;
          await editor.apply(
            editor.transaction
              ..updateNode(node, {'caption': 'Edited in Flutter\n第二行'}),
          );
          if (expected['preview_type'] == 'embed') {
            await convertLinkPreviewNodeToBookmark(editor, node);
          } else {
            await convertLinkPreviewNodeToEmbed(editor, node);
          }
          expect(
            jsonDecode(node.toBlock().data),
            jsonDecode(fixture['flutterEditedData'] as String),
          );
          editor.dispose();
        },
      );
    }
  }
}
