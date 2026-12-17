import 'dart:convert';
import 'dart:io';

import 'package:appflowy/features/workspace/workspace.dart';
import 'package:appflowy/plugins/document/application/document_data_pb_extension.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/breadcrumb/breadcrumb_block_component.dart';
import 'package:appflowy/plugins/document/presentation/editor_plugins/breadcrumb/widgets.dart';
import 'package:appflowy_backend/protobuf/flowy-document/protobuf.dart';
import 'package:appflowy_backend/protobuf/flowy-folder/view.pb.dart';
import 'package:appflowy_backend/protobuf/flowy-user/protobuf.dart';
import 'package:appflowy_backend/rust_stream.dart';
import 'package:appflowy_ui/appflowy_ui.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Workspace extends Mock implements UserWorkspaceBloc {}

void main() {
  tearDownAll(() => RustStreamReceiver.shared.dispose());
  testWidgets(
    'Web breadcrumb renders the active ancestors and saves without a path',
    (tester) async {
      SharedPreferences.setMockInitialValues({});
      EasyLocalization.logger.enableLevels = [];
      await EasyLocalization.ensureInitialized();
      final block = jsonDecode(
        File(const String.fromEnvironment('WEB_BLOCK')).readAsStringSync(),
      );
      final node = BlockPB(
        id: block['blockId'],
        ty: block['type'],
        data: jsonEncode(block['data']),
      ).toNode(meta: MetaPB());
      expect(BreadcrumbBlockComponentBuilder().validate(node), isTrue);
      expect(node.type, breadcrumbNode().type);
      final workspace = _Workspace();
      when(
        () => workspace.state,
      ).thenReturn(UserWorkspaceState.initial(UserProfilePB()));
      await tester.pumpWidget(
        AppFlowyTheme(
          data: AppFlowyDefaultTheme().light(),
          child: MaterialApp(
            home: Scaffold(
              body: Provider<UserWorkspaceBloc>.value(
                value: workspace,
                child: BreadcrumbRow(
                  ancestors: [
                    ViewPB(id: 'workspace'),
                    ViewPB(id: 'parent', name: 'Launch'),
                    ViewPB(id: 'page', name: 'Release notes'),
                  ],
                  isDeleted: false,
                  isEditable: true,
                  onRefresh: () {},
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Launch'), findsOneWidget);
      expect(tester.getSize(find.text('Release notes')).width, greaterThan(0));
      final saved = node.toBlock();
      expect(jsonDecode(saved.data), isEmpty);
      File(const String.fromEnvironment('NATIVE_BLOCK')).writeAsStringSync(
        jsonEncode({'type': saved.ty, 'data': jsonDecode(saved.data)}),
      );
    },
  );
}
