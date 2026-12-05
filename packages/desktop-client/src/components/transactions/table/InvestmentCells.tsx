// Cells of the investment columns (action, security, units, price, fee) in
// the transaction table of an investment account.
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';

import { styles } from '@actual-app/components/styles';
import { INVESTMENT_ACTIONS } from '@actual-app/core/shared/investments';
import {
  amountToCurrency,
  amountToInteger,
  integerToCurrencyWithDecimal,
} from '@actual-app/core/shared/util';
import type {
  InvestmentAction,
  SecurityEntity,
} from '@actual-app/core/types/models';
import { useQuery } from '@tanstack/react-query';

import { Autocomplete } from '#components/autocomplete/Autocomplete';
import { SecurityAutocomplete } from '#components/autocomplete/SecurityAutocomplete';
import { Cell, CustomCell, InputCell } from '#components/table';
import { investmentQueries, parseDecimalInput } from '#investments';

import type { InvestmentColumnId } from './columns';
import type { SerializedTransaction, TransactionUpdateFunction } from './utils';

export const INVESTMENT_COLUMN_WIDTHS: Record<InvestmentColumnId, number> = {
  investmentAction: 95,
  security: 90,
  units: 90,
  unitPrice: 95,
  fee: 80,
};

export function useInvestmentActionLabels(): Record<InvestmentAction, string> {
  const { t } = useTranslation();
  return {
    buy: t('Buy'),
    sell: t('Sell'),
    dividend: t('Dividend'),
    interest: t('Interest'),
    fee: t('Fee'),
    split: t('Split'),
    shares_in: t('Shares in'),
    shares_out: t('Shares out'),
    revaluation: t('Revaluation'),
  };
}

function formatDecimal(value: number | null | undefined, maxDigits = 8) {
  if (value == null) {
    return '';
  }
  return value.toLocaleString(undefined, {
    maximumFractionDigits: maxDigits,
  });
}

type InvestmentCellProps = {
  columnId: InvestmentColumnId;
  transaction: SerializedTransaction;
  focusedField: string | undefined;
  isReadOnly: boolean;
  isChild: boolean;
  valueStyle: CSSProperties | null;
  onEdit: (name: string) => void;
  onUpdate: TransactionUpdateFunction;
};

export function InvestmentCell({
  columnId,
  transaction,
  focusedField,
  isReadOnly,
  isChild,
  valueStyle,
  onEdit,
  onUpdate,
}: InvestmentCellProps) {
  const actionLabels = useInvestmentActionLabels();
  const { data: securities = [] } = useQuery(investmentQueries.securityList());
  const width = INVESTMENT_COLUMN_WIDTHS[columnId];
  const onExpose = (name: string) => !isReadOnly && onEdit(name);

  // Split children carry no investment details
  if (isChild || (isReadOnly && transaction.investment_action == null)) {
    return <Cell name={columnId} width={width} value="" />;
  }

  switch (columnId) {
    case 'investmentAction': {
      const action = transaction.investment_action ?? null;
      const items = INVESTMENT_ACTIONS.map(id => ({
        id,
        name: actionLabels[id],
      }));
      return (
        <CustomCell
          name="investmentAction"
          width={width}
          textAlign="flex"
          value={action ?? undefined}
          valueStyle={valueStyle}
          formatter={value =>
            value ? (actionLabels[value as InvestmentAction] ?? '') : ''
          }
          exposed={focusedField === 'investmentAction'}
          onExpose={onExpose}
          onUpdate={value =>
            onUpdate(
              'investment_action',
              (value as InvestmentAction | null) || null,
            )
          }
        >
          {({
            onBlur,
            onKeyDown,
            onUpdate,
            onSave,
            shouldSaveFromKey,
            inputStyle,
          }) => (
            <Autocomplete
              strict
              highlightFirst
              value={action ?? undefined}
              suggestions={items}
              shouldSaveFromKey={shouldSaveFromKey}
              clearOnBlur={false}
              focused
              inputProps={{ onBlur, onKeyDown, style: inputStyle }}
              onUpdate={id => onUpdate(id ?? '')}
              onSelect={id => onSave(id ?? '')}
            />
          )}
        </CustomCell>
      );
    }

    case 'security':
      return (
        <CustomCell
          name="security"
          width={width}
          textAlign="flex"
          value={transaction.security_id ?? undefined}
          valueStyle={valueStyle}
          formatter={(id: SecurityEntity['id'] | undefined) =>
            securities.find(security => security.id === id)?.symbol ?? ''
          }
          exposed={focusedField === 'security'}
          onExpose={onExpose}
          onUpdate={value => onUpdate('security_id', value || null)}
        >
          {({
            onBlur,
            onKeyDown,
            onUpdate,
            onSave,
            shouldSaveFromKey,
            inputStyle,
          }) => (
            <SecurityAutocomplete
              value={transaction.security_id}
              shouldSaveFromKey={shouldSaveFromKey}
              clearOnBlur={false}
              focused
              inputProps={{ onBlur, onKeyDown, style: inputStyle }}
              // Keep the current security while an online result is
              // highlighted; an emptied field clears it
              onUpdate={(id, text) =>
                onUpdate(
                  id ??
                    (text.trim() === '' ? '' : (transaction.security_id ?? '')),
                )
              }
              onSelect={id => onSave(id ?? '')}
            />
          )}
        </CustomCell>
      );

    case 'units':
    case 'unitPrice': {
      const field = columnId === 'units' ? 'units' : 'unit_price';
      const value = transaction[field];
      return (
        <InputCell
          name={columnId}
          type="input"
          width={width}
          textAlign="right"
          value={formatDecimal(value)}
          valueStyle={valueStyle}
          exposed={focusedField === columnId}
          focused={focusedField === columnId}
          onExpose={onExpose}
          style={styles.tnum}
          inputProps={{
            value: value == null ? '' : String(value),
            'data-1p-ignore': true,
          }}
          onUpdate={(text: string) => onUpdate(field, parseDecimalInput(text))}
        />
      );
    }

    case 'fee': {
      const fee = transaction.fee;
      return (
        <InputCell
          name="fee"
          type="input"
          width={width}
          textAlign="right"
          value={fee ? amountToCurrency(fee / 100) : ''}
          valueStyle={valueStyle}
          exposed={focusedField === 'fee'}
          focused={focusedField === 'fee'}
          onExpose={onExpose}
          style={styles.tnum}
          inputProps={{
            value: fee ? integerToCurrencyWithDecimal(fee) : '',
            'data-1p-ignore': true,
          }}
          onUpdate={(text: string) => {
            const parsed = parseDecimalInput(text);
            onUpdate(
              'fee',
              parsed == null ? null : Math.abs(amountToInteger(parsed)),
            );
          }}
        />
      );
    }

    default:
      return null;
  }
}
