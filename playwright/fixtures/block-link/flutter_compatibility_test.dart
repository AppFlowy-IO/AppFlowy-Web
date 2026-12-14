import 'dart:convert';
import 'dart:io';

import 'package:appflowy/plugins/document/application/document_data_pb_extension.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/mention/mention_block.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/mention/mention_page_block.dart';
import 'package:appflowy_backend/log.dart';
import 'package:appflowy_backend/protobuf/flowy-document/protobuf.dart';
import 'package:appflowy_backend/protobuf/flowy-folder/protobuf.dart';
import 'package:appflowy_editor/appflowy_editor.dart';
import 'package:appflowy_ui/appflowy_ui.dart';
import 'package:appflowy/workspace/application/settings/appearance/desktop_appearance.dart';
import 'package:flowy_infra/theme.dart';
import 'package:appflowy/startup/tasks/app_globals.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final fixtures =
      jsonDecode(
            File(
              const String.fromEnvironment('BLOCK_LINK_FIXTURES'),
            ).readAsStringSync(),
          )
          as List;
  final savedFixtures = <Map<String, dynamic>>[];
  tearDownAll(() {
    const output = String.fromEnvironment('BLOCK_LINK_OUTPUT');
    if (output.isNotEmpty)
      File(output).writeAsStringSync(
        const JsonEncoder.withIndent('  ').convert(savedFixtures),
      );
  });
  setUpAll(() async {
    Log.shared.disableLog = true;
    SharedPreferences.setMockInitialValues({});
    EasyLocalization.logger.enableLevels = [];
    await EasyLocalization.ensureInitialized();
  });
  for (final fixture in fixtures) {
    for (final dark in [false, true]) {
      testWidgets(
        '${fixture['name']} reads, renders and saves in Flutter dark=$dark',
        (tester) async {
          final node =
              BlockPB(
                id: 'mention',
                ty: 'paragraph',
                data: '{}',
                externalId: 'text',
                externalType: 'text',
              ).toNode(
                meta: MetaPB(textMap: {'text': jsonEncode(fixture['delta'])}),
              );
          final insert = node.delta!.whereType<TextInsert>().single;
          final mention = MentionBlockKeys.parseMention(
            insert.attributes?[MentionBlockKeys.mention],
          )!;
          expect(mention['type'], 'page');
          expect(mention['block_id'], 'linked-block');
          final editor = EditorState(
            document: Document(root: pageNode(children: [node])),
          );
          await tester.pumpWidget(
            AppFlowyTheme(
              data: dark
                  ? AppFlowyDefaultTheme().dark()
                  : AppFlowyDefaultTheme().light(),
              child: MaterialApp(
                navigatorKey: AppGlobals.rootNavKey,
                theme: DesktopAppearance().getThemeData(
                  AppTheme.fallback,
                  dark ? Brightness.dark : Brightness.light,
                  '',
                  'RobotoMono',
                ),
                home: Scaffold(
                  body: SizedBox(
                    width: 320,
                    child: MentionPageBlock(
                      editorState: editor,
                      pageId: mention['page_id'],
                      blockId: mention['block_id'],
                      node: node,
                      textStyle: const TextStyle(
                        fontSize: 16,
                        color: Colors.blue,
                      ),
                      index: 0,
                      initialView: ViewPB(
                        id: mention['page_id'],
                        name: 'Design Backlog',
                        layout: ViewLayoutPB.Document,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
          expect(find.text('Design Backlog'), findsOneWidget);
          await tester.pumpWidget(const SizedBox.shrink());
          final transaction = editor.transaction
            ..insertText(node, 0, 'Before ');
          await editor.apply(transaction, withUpdateSelection: false);
          final saved = jsonDecode(node.toBlock().data) as Map<String, dynamic>;
          final savedMention =
              (saved['delta'] as List).last['attributes']['mention'];
          expect(savedMention, mention);
          if (!dark)
            savedFixtures.add({
              'name': '${fixture['name']} edited in Flutter',
              'delta': saved['delta'],
            });
          expect(saved['delta'].first['insert'], 'Before ');
          editor.dispose();
        },
      );
    }
  }
}
